//! Liste fermée des opérations du navigateur. Les chemins restent dans les sélecteurs natifs.
use crate::{Reply, cast, metadata};
use serde::Deserialize;
use serde_json::Value;
use tauri::ipc::{InvokeResponseBody, IpcResponse};

#[derive(Deserialize)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
enum Command {
    List {},
    Mkdir {
        parent: String,
        name: String,
    },
    ImportFile {
        parent: String,
        destination: Option<String>,
    },
    RetryImport {
        id: String,
    },
    ExportFile {
        id: String,
        remote: bool,
    },
    ConnectS3 {
        file: bool,
    },
    DisconnectS3 {
        id: String,
    },
    S3Destinations {},
    CopyS3 {
        id: String,
        destination: String,
    },
    Share {
        request: crate::drive::ShareRequest,
    },
    ProbeMetadata {
        id: String,
    },
    SearchMetadata {
        provider: String,
        query: String,
    },
    AttachMetadata {
        id: String,
        token: String,
    },
    CastDiscover {
        seconds: Option<u8>,
    },
    CastStart {
        id: String,
        device: String,
        page: u32,
        consent: bool,
        minutes: Option<u16>,
    },
    CastControl {
        action: String,
        value: f64,
    },
    AudioTrack {
        id: String,
        index: u32,
    },
    SubtitleTrack {
        id: String,
        index: Option<u32>,
        external: Option<String>,
    },
    TrackWindow {
        id: String,
        index: u32,
        start: u32,
        subtitle: bool,
    },
    PreviewVideo {
        id: String,
        remote: bool,
    },
    PdfPage {
        id: String,
        remote: bool,
        page: u32,
    },
    PreviewShared {
        id: String,
        name: String,
        page: u32,
    },
    OpenVideo {
        id: String,
        remote: bool,
    },
    OpenShared {
        id: String,
        name: String,
    },
    CloseVideo {},
}

fn decode(command: &str, args: Value) -> Reply<Command> {
    let invalid = "Commande ou paramètres invalides";
    if !args.is_object()
        || command.len() > 32
        || (command == "share" && !args["request"].is_object())
    {
        return Err(invalid.into());
    }
    let mut envelope = serde_json::Map::new();
    envelope.insert(command.into(), args);
    let parsed = serde_json::from_value(Value::Object(envelope)).map_err(|_| invalid)?;
    if let Command::CastStart {
        minutes: Some(minutes),
        ..
    } = &parsed
        && !matches!(*minutes, 30 | 180)
    {
        return Err(invalid.into());
    }
    if let Command::SubtitleTrack {
        index, external, ..
    } = &parsed
        && index.is_some() == external.is_some()
    {
        return Err(invalid.into());
    }
    Ok(parsed)
}

type Response = Reply<(String, Vec<u8>)>;

fn encode(value: impl IpcResponse) -> Response {
    match value.body().map_err(|_| crate::FAILURE)? {
        InvokeResponseBody::Json(json) => Ok(("application/json".into(), json.into_bytes())),
        InvokeResponseBody::Raw(bytes) => Ok(("application/octet-stream".into(), bytes)),
    }
}

fn media(path: String) -> Response {
    let ticket = path.strip_prefix("/media/").ok_or(crate::FAILURE)?;
    if ticket.len() != 64 || !ticket.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err(crate::FAILURE.into());
    }
    encode(path)
}

pub async fn invoke(app: tauri::AppHandle, command: &str, args: Value) -> Response {
    use Command::*;
    match decode(command, args)? {
        List {} => encode(crate::list(app).await?),
        Mkdir { parent, name } => encode(crate::mkdir(app, parent, name).await?),
        ImportFile {
            parent,
            destination,
        } => encode(crate::import_file(app, parent, destination).await?),
        RetryImport { id } => encode(crate::retry_import(app, id).await?),
        ExportFile { id, remote } => encode(crate::export_file(app, id, remote).await?),
        ConnectS3 { file } => encode(crate::connect_s3(app, file).await?),
        DisconnectS3 { id } => {
            crate::disconnect_s3(app, id).await?;
            encode(())
        }
        S3Destinations {} => encode(crate::s3_destinations(app).await?),
        CopyS3 { id, destination } => encode(crate::copy_s3(app, id, destination).await?),
        Share { request } => encode(crate::share(app, request).await?),
        ProbeMetadata { id } => encode(metadata::probe_metadata(app, id).await?),
        SearchMetadata { provider, query } => {
            encode(metadata::search_metadata(app, provider, query).await?)
        }
        AttachMetadata { id, token } => encode(metadata::attach_metadata(app, id, token).await?),
        CastDiscover { seconds } => encode(cast::cast_discover(app, seconds).await?),
        CastStart {
            id,
            device,
            page,
            consent,
            minutes,
        } => {
            cast::cast_start(app, id, device, page, consent, minutes).await?;
            encode(())
        }
        CastControl { action, value } => {
            cast::cast_control(app, action, value).await?;
            encode(())
        }
        AudioTrack { id, index } => encode(crate::audio_track(app, id, index).await?),
        SubtitleTrack {
            id,
            index,
            external,
        } => encode(crate::subtitle_track(app, id, index, external).await?),
        TrackWindow {
            id,
            index,
            start,
            subtitle,
        } => encode(crate::track_window(app, id, index, start, subtitle).await?),
        PreviewVideo { id, remote } => encode(crate::preview_video(app, id, remote).await?),
        PdfPage { id, remote, page } => encode(crate::pdf_page(app, id, remote, page).await?),
        PreviewShared { id, name, page } => {
            encode(crate::preview_shared(app, id, name, page).await?)
        }
        OpenVideo { id, remote } => media(crate::web_open(app, id, remote, None).await?),
        OpenShared { id, name } => media(crate::web_open(app, id, true, Some(name)).await?),
        CloseVideo {} => {
            crate::web_close(app)?;
            encode(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn rejects_privileged_commands_and_ambiguous_types() {
        for name in [
            "cast_status",
            "lock",
            "unlock",
            "start_companion",
            "stop_companion",
            "companion_active",
            "start_web",
            "start_remote",
            "stop_web",
            "run",
            "unknown",
        ] {
            assert!(decode(name, json!({})).is_err());
        }
        for (command, args) in [
            ("list", json!([])),
            ("list", json!({"path":"x"})),
            ("import_file", json!({"parent":"","path":"x"})),
            ("open_video", json!({"id":"x","remote":"true"})),
            ("connect_s3", json!({"file":"x"})),
            ("share", json!({"request":{"action":"list","url":"x"}})),
            ("audio_track", json!({"id":"x","index":-1})),
            ("subtitle_track", json!({"id":"x","index":0,"external":"y"})),
            ("subtitle_track", json!({"id":"x"})),
            ("preview_video", json!({"id":"x"})),
        ] {
            assert!(decode(command, args).is_err());
        }
        for (minutes, allowed) in [(30, true), (180, true), (720, false), (721, false)] {
            let args = json!({"id":"a","device":"b","page":0,"consent":true,"minutes":minutes});
            assert_eq!(decode("cast_start", args).is_ok(), allowed);
        }
        assert!(decode("s3_destinations", json!({})).is_ok());
        assert!(decode("connect_s3", json!({"file":false})).is_ok());
        assert!(decode("import_file", json!({"parent":""})).is_ok());
        assert!(
            decode(
                "subtitle_track",
                json!({"id":"x","external":"y","index":null})
            )
            .is_ok()
        );
    }
    #[test]
    fn response_types_and_local_tickets() {
        assert_eq!(
            encode(()).unwrap(),
            ("application/json".into(), b"null".to_vec())
        );
        let raw = tauri::ipc::Response::new(vec![0u8, 255]);
        assert_eq!(
            encode(raw).unwrap(),
            ("application/octet-stream".into(), vec![0, 255])
        );
        let path = format!("/media/{}", "a".repeat(64));
        assert!(media(format!("http://localhost{path}")).is_err());
        assert!(media(format!("{path}?x")).is_err());
        assert!(media(path).is_ok());
    }
}
