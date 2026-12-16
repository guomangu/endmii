//! Recherches à la demande. Aucun chemin, nom de fichier ou secret du profil.
use serde::{
    Deserialize, Deserializer,
    de::{MapAccess, SeqAccess, Visitor},
};
use serde_json::{Value, json};
use std::{
    collections::{HashMap, HashSet},
    fmt,
    sync::Mutex,
    time::{Duration, Instant},
};
use url::Url;

const LIMIT: u64 = 1024 * 1024;
const TTL: Duration = Duration::from_secs(300);
const INVALID: &str = "Réponse de métadonnées invalide";
const OFFLINE: &str = "Service de métadonnées indisponible";

#[derive(Clone, serde::Serialize)]
pub struct Candidate {
    pub title: String,
    pub data: Value,
}

struct Source {
    url: Url,
    records: &'static str,
    titles: &'static [&'static str],
    attribution: &'static str,
}

type Spec<'a> = (
    &'static str,
    &'static str,
    &'static [&'static str],
    &'static str,
    Vec<(&'static str, &'a str)>,
);

fn source(provider: &str, query: &str) -> Result<Source, String> {
    if !(1..=160).contains(&query.chars().count())
        || query.chars().any(char::is_control)
        || query.trim().is_empty()
    {
        return Err("Saisir une recherche de 1 à 160 caractères".into());
    }
    let (base, records, titles, attribution, params): Spec<'_> = match provider {
        "MusicBrainz" => (
            "https://musicbrainz.org/ws/2/recording/",
            "recordings",
            &["/title"],
            "MusicBrainz",
            vec![("query", query), ("fmt", "json"), ("limit", "8")],
        ),
        "iTunes" => (
            "https://itunes.apple.com/search",
            "results",
            &["/trackName", "/collectionName", "/artistName"],
            "Apple iTunes Search",
            vec![("term", query), ("limit", "8")],
        ),
        "Open Opus" => (
            "https://api.openopus.org/composer/list/search/",
            "composers",
            &["/complete_name", "/name"],
            "Open Opus",
            vec![],
        ),
        "TVmaze" => (
            "https://api.tvmaze.com/search/shows",
            "",
            &["/show/name"],
            "TVmaze · https://www.tvmaze.com/ · CC BY-SA 4.0 · https://creativecommons.org/licenses/by-sa/4.0/",
            vec![("q", query)],
        ),
        "Kitsu" => (
            "https://kitsu.io/api/edge/anime",
            "data",
            &[
                "/attributes/canonicalTitle",
                "/attributes/titles/en",
                "/attributes/titles/ja_jp",
            ],
            "Kitsu",
            vec![("filter[text]", query), ("page[limit]", "8")],
        ),
        "Wikidata" => (
            "https://www.wikidata.org/w/api.php",
            "search",
            &["/label", "/id"],
            "Wikidata · CC0",
            vec![
                ("action", "wbsearchentities"),
                ("language", "fr"),
                ("format", "json"),
                ("search", query),
                ("limit", "8"),
            ],
        ),
        _ => return Err("Source inconnue".into()),
    };
    let mut url = Url::parse(base).map_err(|_| INVALID)?;
    if provider == "Open Opus" {
        url.path_segments_mut()
            .map_err(|_| INVALID)?
            .pop_if_empty()
            .push(&format!("{query}.json"));
    } else {
        url.query_pairs_mut().extend_pairs(params);
    }
    Ok(Source {
        url,
        records,
        titles,
        attribution,
    })
}

// Un nom de champ répété devient une liste sans aplatir un tableau préexistant.
struct Fields(Value);
struct Json;
impl<'de> Deserialize<'de> for Fields {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        d.deserialize_any(Json)
    }
}
impl<'de> Visitor<'de> for Json {
    type Value = Fields;
    fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("JSON")
    }
    fn visit_unit<E>(self) -> Result<Fields, E> {
        Ok(Fields(Value::Null))
    }
    fn visit_str<E>(self, v: &str) -> Result<Fields, E> {
        Ok(Fields(v.into()))
    }
    fn visit_bool<E>(self, v: bool) -> Result<Fields, E> {
        Ok(Fields(v.into()))
    }
    fn visit_u64<E>(self, v: u64) -> Result<Fields, E> {
        Ok(Fields(v.into()))
    }
    fn visit_i64<E>(self, v: i64) -> Result<Fields, E> {
        Ok(Fields(v.into()))
    }
    fn visit_f64<E>(self, v: f64) -> Result<Fields, E> {
        Ok(Fields(v.into()))
    }
    fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Fields, A::Error> {
        let mut values = Vec::new();
        while let Some(Fields(v)) = seq.next_element()? {
            values.push(v);
        }
        Ok(Fields(Value::Array(values)))
    }
    fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Fields, A::Error> {
        let mut fields = serde_json::Map::new();
        let mut repeats = HashSet::new();
        while let Some((key, Fields(value))) = map.next_entry::<String, Fields>()? {
            if let Some(first) = fields.get_mut(&key) {
                if repeats.insert(key) {
                    *first = Value::Array(vec![first.take(), value]);
                } else if let Value::Array(values) = first {
                    values.push(value);
                }
            } else {
                fields.insert(key, value);
            }
        }
        Ok(Fields(Value::Object(fields)))
    }
}

fn candidates(provider: &str, source: &Source, bytes: &[u8]) -> Result<Vec<Candidate>, String> {
    let Fields(mut root) = serde_json::from_slice(bytes).map_err(|_| INVALID)?;
    let records = if source.records.is_empty() {
        root
    } else {
        root[source.records].take()
    };
    let Value::Array(records) = records else {
        return Err(INVALID.into());
    };
    let mut output = Vec::new();
    for (i, record) in records.into_iter().take(8).enumerate() {
        if !record.is_object() {
            return Err(INVALID.into());
        }
        let title = source
            .titles
            .iter()
            .find_map(|path| {
                record
                    .pointer(path)?
                    .as_str()
                    .filter(|v| !v.trim().is_empty())
            })
            .map(|s| s.chars().take(180).collect())
            .unwrap_or_else(|| format!("{provider} · {}", i + 1));
        output.push(Candidate{title,data:json!({"provider":provider,"source":source.url.origin().ascii_serialization(),"attribution":source.attribution,"record":record})});
    }
    Ok(output)
}

struct Slot {
    last: Instant,
    hit: Option<(String, Vec<Candidate>)>,
}
static CACHE: Mutex<Option<HashMap<String, Slot>>> = Mutex::new(None);

pub fn clear() {
    if let Some(cache) = CACHE.lock().unwrap_or_else(|e| e.into_inner()).as_mut() {
        for slot in cache.values_mut() {
            slot.hit = None;
        }
    }
}

pub fn search(provider: &str, query: &str) -> Result<Vec<Candidate>, String> {
    let query = query.trim();
    let source = source(provider, query)?;
    let mut cache = CACHE.try_lock().map_err(|_| "Recherche déjà en cours")?;
    let slots = cache.get_or_insert_with(HashMap::new);
    let spacing = Duration::from_secs(if provider == "iTunes" { 4 } else { 2 });
    if let Some(slot) = slots.get(provider) {
        if let Some((term, items)) = &slot.hit
            && term == query
            && slot.last.elapsed() < TTL
        {
            return Ok(items.clone());
        }
        if slot.last.elapsed() < spacing {
            return Err("Attendez quelques secondes avant une nouvelle recherche".into());
        }
    }
    let slot = slots.entry(provider.to_owned()).or_insert_with(|| Slot {
        last: Instant::now(),
        hit: None,
    });
    slot.last = Instant::now();
    slot.hit = None;
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .https_only(true)
        .proxy(None)
        .max_redirects(0)
        .http_status_as_error(false)
        .user_agent("GUUU/0.1.0 (https://github.com/guomangu/endmii)")
        .timeout_connect(Some(Duration::from_secs(8)))
        .timeout_global(Some(Duration::from_secs(16)))
        .build()
        .into();
    let mut response = agent
        .get(source.url.as_str())
        .header(
            "Accept",
            if provider == "Kitsu" {
                "application/vnd.api+json"
            } else {
                "application/json"
            },
        )
        .call()
        .map_err(|_| OFFLINE)?;
    if response.status().as_u16() == 429 {
        return Err("Quota du fournisseur atteint".into());
    }
    if response.status().as_u16() != 200 {
        return Err(OFFLINE.into());
    }
    let bytes = response
        .body_mut()
        .with_config()
        .limit(LIMIT)
        .read_to_vec()
        .map_err(|_| INVALID)?;
    let result = candidates(provider, &source, &bytes)?;
    slot.hit = Some((query.to_owned(), result.clone()));
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fixed_origins_and_encoding() {
        for name in [
            "MusicBrainz",
            "iTunes",
            "Open Opus",
            "TVmaze",
            "Kitsu",
            "Wikidata",
        ] {
            let s = source(name, "A/B é&x=1#test").unwrap();
            assert_eq!(s.url.scheme(), "https");
            assert!(s.url.fragment().is_none());
            assert!(!s.url.query_pairs().any(|(key, _)| key == "x"));
            assert!(s.url.as_str().contains("%2F"));
        }
        assert!(source("unknown", "test").is_err());
        assert!(source("iTunes", " ").is_err());
        assert!(source("MusicBrainz", &"x".repeat(161)).is_err());
    }
    #[test]
    fn preserves_opaque_fields() {
        let src = source("TVmaze", "test").unwrap();
        let rows = candidates(
            "TVmaze",
            &src,
            br#"[{"show":{"name":"A","x":[true],"x":2,"x":null},"z":{"a":"<tag>"}}]"#,
        )
        .unwrap();
        let row = &rows[0];
        assert_eq!(row.title, "A");
        assert_eq!(row.data["record"]["show"]["x"], json!([[true], 2, null]));
        assert_eq!(row.data["record"]["z"]["a"], "<tag>");
        assert!(
            row.data["attribution"]
                .as_str()
                .unwrap()
                .contains("CC BY-SA")
        );
        assert!(candidates("TVmaze", &src, b"{}").is_err());
    }
}
