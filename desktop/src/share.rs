//! Seule la vue publique de l'espace traverse l'IPC. Les ancres restent dans index.age.
use super::*;
use guuu::{
    exchange::{self, View},
    store::{Store, random_space},
};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ShareRequest {
    action: String,
    id: Option<String>,
    destination: Option<String>,
    code: Option<String>,
    expected: Option<String>,
    role: Option<String>,
    name: Option<String>,
    text: Option<String>,
    file: Option<String>,
}

#[derive(Serialize)]
struct Summary {
    id: String,
    destination: String,
}

#[derive(Serialize)]
pub struct ShareReply {
    card: String,
    fingerprint: String,
    spaces: Vec<Summary>,
    #[serde(skip_serializing_if = "Option::is_none")]
    view: Option<View>,
    #[serde(skip_serializing_if = "Option::is_none")]
    result: Option<String>,
}

fn required(field: &Option<String>) -> Result<&str> {
    field.as_deref().context("Champ manquant")
}

impl Drive {
    pub fn share(&mut self, request: ShareRequest) -> Result<ShareReply> {
        // Old clients may still submit the full invitation request. Reject it
        // before resolving a space or opening a destination, even with a valid pin.
        ensure!(
            request.action != "invite" && request.role.is_none(),
            "Nouvelle invitation indisponible. Isolation du stockage non vérifiée."
        );
        let (view, result) = match request.action.as_str() {
            "list" => (None, None),
            "inspect" => (None, Some(exchange::inspect(required(&request.code)?)?)),
            "create" | "join" => {
                let destination = required(&request.destination)?;
                let create = request.action == "create";
                let id = if create {
                    random_space()?
                } else {
                    exchange::invitation_space(required(&request.code)?)?
                };
                ensure!(!self.spaces.contains_key(&id), "Espace déjà connu");
                let mut store = Store::s3(crate::destinations::config(destination)?, &id)?;
                let space = if create {
                    exchange::create(&mut store, &self.device, &id, destination)?
                } else {
                    exchange::join(
                        &store,
                        &self.device,
                        destination,
                        required(&request.code)?,
                        required(&request.expected)?,
                    )?
                };
                space.validate()?;
                ensure!(
                    space.id() == id && space.destination() == destination,
                    "Contexte invalide"
                );
                self.spaces.insert(id.clone(), space);
                self.persist_spaces()?;
                (Some(self.share_view(&id, &mut store)?), None)
            }
            "attach" => {
                ensure!(
                    request.name.is_none() && request.text.is_none(),
                    "Seul un identifiant est accepté"
                );
                let id = required(&request.id)?;
                let destination = self
                    .spaces
                    .get(id)
                    .context("Espace absent")?
                    .destination()
                    .to_owned();
                let mut store = Store::s3(crate::destinations::config(&destination)?, id)?;
                let config = crate::destinations::config(&destination)?;
                let (entry, reader) = self.attachment_source(required(&request.file)?)?;
                let result = self.spaces.get_mut(id).context("Espace absent")?.attach(
                    &mut store,
                    &self.device,
                    config,
                    &entry.name,
                    entry.size,
                    reader,
                );
                self.persist_spaces()?;
                let code = result?;
                (self.share_view(id, &mut store).ok(), Some(code))
            }
            "view" | "submit" | "accept" | "read" | "revoke" => {
                let id = required(&request.id)?;
                let space = self.spaces.get_mut(id).context("Espace absent")?;
                let mut store = Store::s3(crate::destinations::config(space.destination())?, id)?;
                let device = &self.device;
                let operation = match request.action.as_str() {
                    "submit" => space
                        .submit(
                            &mut store,
                            device,
                            required(&request.name)?,
                            required(&request.text)?,
                        )
                        .map(Some),
                    "accept" => space
                        .accept(&mut store, device, required(&request.code)?)
                        .map(|_| None),
                    "read" => space
                        .read(&mut store, device, required(&request.name)?)
                        .map(Some),
                    "revoke" => space
                        .revoke(&mut store, device, required(&request.expected)?)
                        .map(|_| None),
                    _ => Ok(None),
                };
                // Une synchronisation peut avoir réussi avant un échec métier.
                if request.action != "view" {
                    self.persist_spaces()?;
                }
                let result = operation?;
                let view = match self.share_view(id, &mut store) {
                    Ok(view) => Some(view),
                    Err(_) if request.action == "submit" => None,
                    Err(error) => return Err(error),
                };
                (view, result)
            }
            _ => anyhow::bail!("Action inconnue"),
        };
        Ok(ShareReply {
            card: exchange::card(&self.device),
            fingerprint: exchange::fingerprint(&self.device),
            spaces: self
                .spaces
                .values()
                .map(|space| Summary {
                    id: space.id().to_owned(),
                    destination: space.destination().to_owned(),
                })
                .collect(),
            view,
            result,
        })
    }

    pub fn shared_reader(
        &mut self,
        id: &str,
        name: &str,
    ) -> Result<(u64, impl Read + Seek + Send + use<>)> {
        let space = self.spaces.get_mut(id).context("Espace absent")?;
        let mut store = Store::s3(crate::destinations::config(space.destination())?, id)?;
        let config = crate::destinations::config(space.destination())?;
        let result = space.open_media(&mut store, &self.device, config, name);
        self.persist_spaces()?;
        result
    }

    fn share_view(&mut self, id: &str, store: &mut Store) -> Result<View> {
        let view = self
            .spaces
            .get_mut(id)
            .context("Espace absent")?
            .view(store, &self.device);
        self.persist_spaces()?;
        view
    }

    fn persist_spaces(&self) -> Result<()> {
        self.save()?;
        self._lock.sync_all()?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn offline_drive(dir: &tempfile::TempDir) -> Result<Drive> {
        Ok(Drive {
            root: dir.path().to_owned(),
            _lock: DirectoryLock::acquire(dir.path())?,
            device: Device::generate()?,
            entries: vec![],
            receipts: BTreeMap::new(),
            checkpoints: BTreeMap::new(),
            spaces: BTreeMap::new(),
        })
    }

    #[test]
    fn invite_denied_before_storage() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let mut drive = offline_drive(&dir)?;
        let guest = Device::generate()?;
        for role in [Some("reader"), Some("contributor"), None] {
            let request = serde_json::from_value(serde_json::json!({
                "action": "invite",
                "id": "a".repeat(64),
                "destination": "b".repeat(64),
                "code": exchange::card(&guest),
                "expected": exchange::fingerprint(&guest),
                "role": role,
            }))?;
            let Err(error) = drive.share(request) else {
                anyhow::bail!("Invitation émise sans preuve d’isolation")
            };
            assert!(
                error
                    .to_string()
                    .contains("Isolation du stockage non vérifiée")
            );
        }
        assert!(drive.spaces.is_empty());
        assert!(!dir.path().join("index.age").exists());
        Ok(())
    }

    #[test]
    fn offline_card_and_inspect() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let mut drive = offline_drive(&dir)?;
        let list = drive.share(serde_json::from_str(r#"{"action":"list"}"#)?)?;
        let inspect = drive.share(serde_json::from_value(
            serde_json::json!({"action":"inspect","code":list.card}),
        )?)?;
        assert!(inspect.result.as_deref() == Some(list.fingerprint.as_str()));
        assert!(inspect.spaces.is_empty() && inspect.view.is_none());
        assert!(!dir.path().join("index.age").exists());
        Ok(())
    }
}
