//! Les jetons désignent uniquement les résultats de la dernière recherche de cette session.
use crate::{FAILURE, LOCKED, Reply, Session, drive::EntryView, providers};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::Manager;

#[derive(Default)]
pub struct Results {
    generation: u64,
    current: Option<Selection>,
}
struct Selection {
    time: Instant,
    provider: String,
    choices: Vec<Choice>,
}

#[derive(serde::Serialize, Clone)]
pub struct Choice {
    token: String,
    #[serde(flatten)]
    candidate: providers::Candidate,
}

pub type Metadata = Mutex<Results>;

impl Results {
    pub fn clear(&mut self) {
        self.current = None;
        self.generation = self.generation.wrapping_add(1);
    }
    fn lookup(&self, token: &str) -> Reply<(&str, &serde_json::Value)> {
        let error = "Résultat expiré. Relancez la recherche.";
        let selection = self
            .current
            .as_ref()
            .filter(|s| s.time.elapsed() < Duration::from_secs(600))
            .ok_or(error)?;
        let item = selection
            .choices
            .iter()
            .find(|c| c.token == token)
            .ok_or(error)?;
        Ok((&selection.provider, &item.candidate.data))
    }
}

#[tauri::command]
pub async fn probe_metadata(app: tauri::AppHandle, id: String) -> Reply<Vec<EntryView>> {
    crate::run(move || {
        let session = app.state::<Session>();
        let mut guard = session.lock().map_err(|_| FAILURE)?;
        let drive = guard.as_mut().ok_or(LOCKED)?;
        drive
            .probe_metadata(&id)
            .map_err(|_| "Analyse impossible. Vérifiez le format, la source et FFprobe.")?;
        Ok(drive.views())
    })
    .await
}

#[tauri::command]
pub async fn search_metadata(
    app: tauri::AppHandle,
    provider: String,
    query: String,
) -> Reply<Vec<Choice>> {
    crate::run(move || {
        let state = app.state::<Metadata>();
        let generation = {
            let session = app.state::<Session>();
            let guard = session.lock().map_err(|_| FAILURE)?;
            guard.as_ref().ok_or(LOCKED)?;
            let mut results = state.lock().map_err(|_| FAILURE)?;
            results.clear();
            results.generation
        };
        let mut choices = Vec::new();
        for candidate in providers::search(&provider, &query)? {
            let mut nonce = [0u8; 32];
            getrandom::fill(&mut nonce).map_err(|_| FAILURE)?;
            choices.push(Choice {
                token: hex::encode(nonce),
                candidate,
            });
        }
        let mut results = state.lock().map_err(|_| FAILURE)?;
        if results.generation != generation {
            return Err("Recherche annulée.".into());
        }
        results.current = Some(Selection {
            time: Instant::now(),
            provider,
            choices: choices.clone(),
        });
        Ok(choices)
    })
    .await
}

#[tauri::command]
pub async fn attach_metadata(
    app: tauri::AppHandle,
    id: String,
    token: String,
) -> Reply<Vec<EntryView>> {
    crate::run(move || {
        let session = app.state::<Session>();
        let mut guard = session.lock().map_err(|_| FAILURE)?;
        let drive = guard.as_mut().ok_or(LOCKED)?;
        let state = app.state::<Metadata>();
        let mut results = state.lock().map_err(|_| FAILURE)?;
        let (provider, data) = results.lookup(&token)?;
        drive
            .attach_metadata(&id, provider, data.clone())
            .map_err(|_| "Fiche refusée ou index trop volumineux.")?;
        results.clear();
        Ok(drive.views())
    })
    .await
}

#[test]
fn candidate_binding_and_expiry() {
    let mut results = Results::default();
    assert!(results.lookup("invalid").is_err());
    results.current = Some(Selection {
        time: Instant::now(),
        provider: "TVmaze".into(),
        choices: vec![Choice {
            token: "one".into(),
            candidate: providers::Candidate {
                title: "Série".into(),
                data: serde_json::json!({"unknown":[1,1]}),
            },
        }],
    });
    assert_eq!(results.lookup("one").unwrap().1["unknown"][1], 1);
    assert!(results.lookup("two").is_err());
    results.current.as_mut().unwrap().time -= Duration::from_secs(601);
    assert!(results.lookup("one").is_err());
    results.clear();
    assert!(results.current.is_none());
}
