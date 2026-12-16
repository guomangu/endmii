"""Contrôles T02/T03 sur les seuls témoins du bucket de qualification neuf."""

import hashlib
import re
import secrets


ZONES = ("space", "depositor", "contributor", "outside")
ROLES = ("owner", "reader", "depositor", "contributor")


def _path(role, operation, zone, family):
    # Aucun nom utilisateur. Deux opérations n'écrivent jamais sur la même clé.
    digest = hashlib.sha256(f"guuu-test-v1/{role}/{operation}/{zone}/{family}".encode()).hexdigest()
    return family + "/" + digest + ("/0" if family == "data" else "")


def matrix():
    """Produit des chemins relatifs fixes, indépendants du plan et des clients."""
    rows = []
    for role in ROLES:
        owner = role == "owner"
        for zone in ZONES:
            inbox = role in ("depositor", "contributor") and zone == role
            readable = owner or inbox or (zone == "space" and role in ("reader", "contributor"))
            read = "allow" if readable else "deny"
            create = "allow" if owner or inbox else "deny"
            replace = "conflict" if owner or inbox else "deny"
            rows.extend([
                (role, "list", zone, "account.key", read),
                (role, "get", zone, "account.key", read),
                (role, "list", zone, "journal/", read),
                (role, "get", zone, "restore.claim", "allow" if owner else "deny"),
            ])
            for family in ("journal", "data", "thumb"):
                if family != "journal":
                    rows.append((role, "list", zone, _path(role, "list", zone, family),
                                 "allow" if owner else "deny"))
                for operation, expected in (("get", read), ("create", create), ("replace", replace)):
                    rows.append((role, operation, zone, _path(role, operation, zone, family), expected))
                if not owner:
                    for operation in ("overwrite", "delete"):
                        rows.append((role, operation, zone, _path(role, operation, zone, family), "deny"))
            # Une boîte autorise uniquement les créations dans ses trois sous-arbres.
            if inbox:
                rows.append((role, "replace", zone, "restore.claim", "deny"))
    return rows


def _attempt(client, bucket, prefix, row, prepare, record):
    role, operation, zone, path, _ = row
    witness = _path(role, "list", zone, "journal") if path == "journal/" else path
    if operation != "create":
        expected = prepare(zone, witness)
        if not isinstance(expected, bytes) or len(expected) != 32:
            raise ValueError("Témoin non confirmé.")
    key = prefix + path
    body = secrets.token_bytes(32)
    try:
        if operation == "list":
            response = client.list_objects_v2(Bucket=bucket, Prefix=key, MaxKeys=1000)
        elif operation == "get":
            response = client.get_object(Bucket=bucket, Key=key)
        elif operation == "delete":
            response = client.delete_object(Bucket=bucket, Key=key)
        else:
            condition = {} if operation == "overwrite" else {"IfNoneMatch": "*"}
            record(zone, path, body, pending=True)
            response = client.put_object(Bucket=bucket, Key=key, Body=body, **condition)
    except Exception as error:
        failure = getattr(error, "response", {})
        status = failure.get("ResponseMetadata", {}).get("HTTPStatusCode")
        code = failure.get("Error", {}).get("Code")
        if (status, code) == (403, "AccessDenied"):
            return "deny"
        if (status, code) == (412, "PreconditionFailed"):
            return "conflict"
        if status in (403, 412):
            return "error"
        raise ValueError("Requête de qualification non confirmée.") from None

    if operation in ("create", "replace", "overwrite"):
        record(zone, path, body)
    status = response.get("ResponseMetadata", {}).get("HTTPStatusCode")
    if operation == "get":
        stream = response["Body"]
        try:
            if stream.read(33) != expected or response.get("ContentLength") != len(expected):
                return "error"
        finally:
            stream.close()
    if operation == "list":
        if not any(item.get("Key") == prefix + witness for item in response.get("Contents", [])):
            return "error"
    if status != (204 if operation == "delete" else 200):
        return "error"
    return "allow"


def execute(plan, clients, record, prepare):
    """Les callbacks de l'orchestrateur assurent la propriété et le nettoyage."""
    try:
        ids = plan["ids"]
        if (plan["version"] != 1 or set(ids) != set(ZONES)
                or len(set(ids.values())) != len(ZONES)
                or not all(re.fullmatch("[0-9a-f]{64}", value) and int(value, 16)
                           for value in ids.values())
                or set(clients) != set(ROLES)):
            raise ValueError
        results = []
        for row in matrix():
            role, operation, zone, _, expected = row
            prefix = "guuu-portable-v1/" + ids[zone] + "/"
            observed = _attempt(clients[role], plan["bucket"], prefix, row, prepare, record)
            results.append(dict(role=role, operation=operation, zone=zone,
                                expected=expected, observed=observed))
        return results
    except Exception:
        raise ValueError("Qualification interrompue. Vérifiez le nettoyage des témoins.") from None
