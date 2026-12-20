//! One metered hop at a time. The web client supplies a release ID only.
//! A continuation is issued exclusively by the preceding validated response.
use serde_json::{Value, json};
use std::time::{Duration, Instant};

#[derive(Default)]
pub struct Route {
    next: Option<(String, String, Instant)>,
    last: Option<Instant>,
}

fn release(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(i, b)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                b == b'-'
            } else {
                b.is_ascii_digit() || matches!(b, b'a'..=b'f')
            }
        })
}

fn destination(id: &str, from: &str, raw: &str) -> bool {
    let first = format!("https://coverartarchive.org/release/{id}");
    let archive = format!("https://archive.org/download/mbid-{id}/index.json");
    if from == first {
        return raw == archive;
    }
    if from != archive {
        return false;
    }
    let Ok(url) = url::Url::parse(raw) else {
        return false;
    };
    if url.as_str() != raw
        || url.scheme() != "https"
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return false;
    }
    let Some(node) = url.host_str().and_then(|s| s.strip_suffix(".archive.org")) else {
        return false;
    };
    let mut parts = node.split('.');
    let host = parts.next().unwrap_or_default();
    let region = parts.next().unwrap_or_default();
    let suffix = format!("/items/mbid-{id}/index.json");
    let Some(shard) = url
        .path()
        .strip_prefix('/')
        .and_then(|s| s.strip_suffix(&suffix))
    else {
        return false;
    };
    parts.next().is_none()
        && region.len() == 2
        && region.bytes().all(|b| b.is_ascii_lowercase())
        && (host.starts_with("dn") || host.starts_with("ia"))
        && (5..=12).contains(&host.len())
        && host[2..].bytes().all(|b| b.is_ascii_digit())
        && (1..=3).contains(&shard.len())
        && shard.bytes().all(|b| b.is_ascii_digit())
}

fn summary(id: &str, data: &Value) -> Option<Value> {
    let link = data["release"].as_str()?;
    if link != format!("https://musicbrainz.org/release/{id}")
        && link != format!("http://musicbrainz.org/release/{id}")
    {
        return None;
    }
    let images = data["images"].as_array()?;
    if images.len() > 1000 {
        return None;
    }
    let (mut front, mut back, mut count) = (false, false, 0);
    for image in images {
        if !image["approved"].as_bool()? {
            continue;
        }
        count += 1;
        front |= image["front"].as_bool()?;
        back |= image["back"].as_bool()?;
    }
    Some(json!({"count":count,"front":front,"back":back}))
}

impl Route {
    pub fn step(&mut self, id: &str, advance: bool) -> Option<Value> {
        if !release(id)
            || self
                .last
                .is_some_and(|t| t.elapsed() < Duration::from_secs(2))
        {
            return None;
        }
        let cached = self.next.take();
        let url = if advance {
            let (prior, url, at) = cached?;
            if prior != id || at.elapsed() > Duration::from_secs(60) {
                return None;
            }
            url
        } else {
            format!("https://coverartarchive.org/release/{id}")
        };
        self.last = Some(Instant::now());
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .https_only(true)
            .proxy(None)
            .max_redirects(0)
            .http_status_as_error(false)
            .user_agent("Endmii/0.1.0 (https://github.com/guomangu/endmii)")
            .timeout_global(Some(Duration::from_secs(8)))
            .build()
            .into();
        let mut res = agent
            .get(&url)
            .header("Accept", "application/json")
            .call()
            .ok()?;
        let status = res.status().as_u16();
        let header = |name: &str| res.headers().get(name)?.to_str().ok().map(str::to_owned);
        let retry = header("retry-after").filter(|s| s.len() <= 64);
        let body = match status {
            301 | 302 | 303 | 307 | 308 => {
                let next = header("location")?;
                if !destination(id, &url, &next) {
                    return None;
                }
                self.next = Some((id.to_owned(), next, Instant::now()));
                Value::Null
            }
            200 => {
                if !header("content-type")?
                    .split(';')
                    .next()?
                    .trim()
                    .eq_ignore_ascii_case("application/json")
                {
                    return None;
                }
                let bytes = res
                    .body_mut()
                    .with_config()
                    .limit(512 * 1024)
                    .read_to_vec()
                    .ok()?;
                summary(id, &serde_json::from_slice(&bytes).ok()?)?
            }
            400..=599 => Value::Null,
            _ => return None,
        };
        Some(json!({"value":{"status":status,"retry":retry,"body":body}}))
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    const ID: &str = "76df3287-6cda-33eb-8e9a-044b5e15ffdd";
    #[test]
    fn exact_chain_and_only_approved_flags() {
        let start = format!("https://coverartarchive.org/release/{ID}");
        let middle = format!("https://archive.org/download/mbid-{ID}/index.json");
        let end = format!("https://dn711103.ca.archive.org/0/items/mbid-{ID}/index.json");
        assert!(release(ID) && !release(&ID.replace("a", "/")));
        assert!(destination(ID, &start, &middle) && destination(ID, &middle, &end));
        for other in [
            &end.replace("https:", "http:"),
            &end.replace("archive.org", "archive.org.example"),
            &end.replace(ID, "other"),
            &format!("{end}?x=1"),
            &end.replace("index.json", "cover.jpg"),
        ] {
            assert!(!destination(ID, &middle, other))
        }
        assert!(!destination(ID, &end, &middle));
        let input = json!({"release":format!("https://musicbrainz.org/release/{ID}"),"images":[
          {"front":true,"back":false,"approved":true,"image":"never return"},
          {"front":false,"back":true,"approved":false}]});
        assert_eq!(
            summary(ID, &input),
            Some(json!({"count":1,"front":true,"back":false}))
        );
        assert_eq!(summary("other", &input), None);
    }
}
