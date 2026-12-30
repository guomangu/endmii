//! Fixed, synthetic loopback provider. No discovery, redirection, proxy or
//! token-derived endpoint. Neither upstream errors nor tokens leave this module.
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use openidconnect::{
    AccessTokenHash, AuthUrl, AuthenticationContextClass, AuthorizationCode, ClientId, CsrfToken,
    EndpointNotSet, EndpointSet, HttpRequest, HttpResponse, IssuerUrl, Nonce, OAuth2TokenResponse,
    PkceCodeChallenge, PkceCodeVerifier, RedirectUrl, TokenResponse, TokenUrl,
    core::{CoreAuthenticationFlow, CoreClient, CoreJsonWebKeySet, CoreJwsSigningAlgorithm},
};
use std::{
    io,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

type Client = CoreClient<EndpointSet, EndpointNotSet, EndpointNotSet, EndpointNotSet, EndpointSet>;
const CLIENT_ID: &str = "guuu-pilot";
const MFA: &str = "urn:guuu:mfa";
const MAX_AGE: i64 = 120;

#[derive(Clone)]
pub struct Provider {
    client: Client,
    http: reqwest::Client,
}

impl Provider {
    pub fn new(issuer: &str, jwks: &str, redirect: &str) -> Result<Self, ()> {
        let port = issuer
            .strip_prefix("http://127.0.0.1:")
            .ok_or(())?
            .parse::<u16>()
            .map_err(|_| ())?;
        if port == 0 || issuer != format!("http://127.0.0.1:{port}") || jwks.len() > 16384 {
            return Err(());
        }
        // Static public material only. Reject private parameters and
        // ambiguous key sets instead of silently skipping incompatible keys.
        let config: serde_json::Value = serde_json::from_str(jwks).map_err(|_| ())?;
        let [key] = config["keys"].as_array().ok_or(())?.as_slice() else {
            return Err(());
        };
        let modulus = URL_SAFE_NO_PAD
            .decode(key["n"].as_str().ok_or(())?)
            .map_err(|_| ())?;
        if key["kty"] != "RSA"
            || key["e"] != "AQAB"
            || !(256..=512).contains(&modulus.len())
            || modulus[0] < 128
            || ["d", "p", "q", "dp", "dq", "qi", "oth", "k"]
                .iter()
                .any(|field| key.get(*field).is_some())
        {
            return Err(());
        }
        let keys: CoreJsonWebKeySet = serde_json::from_str(jwks).map_err(|_| ())?;
        if keys.keys().len() != 1 {
            return Err(());
        }
        let client = CoreClient::new(
            ClientId::new(CLIENT_ID.into()),
            IssuerUrl::new(issuer.into()).map_err(|_| ())?,
            keys,
        )
        .set_auth_uri(AuthUrl::new(format!("{issuer}/authorize")).map_err(|_| ())?)
        .set_token_uri(TokenUrl::new(format!("{issuer}/token")).map_err(|_| ())?)
        .set_redirect_uri(RedirectUrl::new(redirect.into()).map_err(|_| ())?);
        let http = reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(3))
            .build()
            .map_err(|_| ())?;
        Ok(Self { client, http })
    }

    pub fn begin(&self) -> (String, String, String, String) {
        let (challenge, verifier) = PkceCodeChallenge::new_random_sha256();
        let (url, state, nonce) = self
            .client
            .authorize_url(
                CoreAuthenticationFlow::AuthorizationCode,
                CsrfToken::new_random,
                Nonce::new_random,
            )
            .set_pkce_challenge(challenge)
            .set_max_age(Duration::from_secs(MAX_AGE as u64))
            .add_auth_context_value(AuthenticationContextClass::new(MFA.into()))
            .add_extra_param("response_mode", "form_post")
            .url();
        (
            url.to_string(),
            state.secret().clone(),
            nonce.secret().clone(),
            verifier.secret().clone(),
        )
    }

    async fn post(http: reqwest::Client, req: HttpRequest) -> Result<HttpResponse, io::Error> {
        let bad = |_| io::Error::other("OIDC");
        let mut response = http
            .execute(req.try_into().map_err(bad)?)
            .await
            .map_err(bad)?;
        let mut body = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(bad)? {
            if body.len() + chunk.len() > 32768 {
                return Err(io::Error::other("OIDC"));
            }
            body.extend_from_slice(&chunk);
        }
        let mut result = HttpResponse::new(body);
        *result.status_mut() = response.status();
        *result.headers_mut() = response.headers().clone();
        Ok(result)
    }

    pub async fn exchange(&self, code: &str, nonce: &str, verifier: &str) -> Result<String, ()> {
        let response = self
            .client
            .exchange_code(AuthorizationCode::new(code.into()))
            .set_pkce_verifier(PkceCodeVerifier::new(verifier.into()))
            .request_async(&|req| Self::post(self.http.clone(), req))
            .await
            .map_err(|_| ())?;
        let id = response.id_token().ok_or(())?;
        let verifier = self
            .client
            .id_token_verifier()
            .set_allowed_algs([CoreJwsSigningAlgorithm::RsaSsaPkcs1V15Sha256]);
        let claims = id
            .claims(&verifier, &Nonce::new(nonce.into()))
            .map_err(|_| ())?;
        if let Some(expected) = claims.access_token_hash() {
            let actual = AccessTokenHash::from_token(
                response.access_token(),
                id.signing_alg().map_err(|_| ())?,
                id.signing_key(&verifier).map_err(|_| ())?,
            )
            .map_err(|_| ())?;
            if *expected != actual {
                return Err(());
            }
        }
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| ())?
            .as_secs() as i64;
        let issued = claims.issue_time().timestamp();
        let auth = claims.auth_time().ok_or(())?.timestamp();
        let expires = claims.expiration().timestamp();
        let methods = claims.auth_method_refs().ok_or(())?;
        if claims.audiences().len() != 1
            || claims
                .authorized_party()
                .is_some_and(|azp| azp.as_str() != CLIENT_ID)
            || claims.auth_context_ref().ok_or(())?.as_str() != MFA
            || !["pwd", "otp"]
                .iter()
                .all(|name| methods.iter().any(|m| m.as_str() == *name))
            || auth < now - MAX_AGE
            || auth > issued
            || issued > now
            || expires <= now
            || expires > issued + MAX_AGE
            || claims.subject().is_empty()
        {
            return Err(());
        }
        Ok(claims.subject().as_str().to_owned())
    }
}
