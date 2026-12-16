use super::multipart::{completion, initiation};

const NS: &str = r#" xmlns="http://s3.amazonaws.com/doc/2006-03-01/""#;
const CANARY: &str = "private-marker-72819";

fn reject(result: anyhow::Result<String>) {
    let Err(error) = result else {
        panic!("Réponse multipart invalide acceptée");
    };
    for cause in error.chain() {
        assert!(!cause.to_string().contains(CANARY));
        assert!(!format!("{cause:?}").contains(CANARY));
    }
}

#[test]
fn s3_xml_preserves_opaque_values_with_or_without_namespace() -> anyhow::Result<()> {
    for namespace in ["", NS] {
        let start = format!(
            r#"<?xml version="1.0" encoding="UTF-8"?>
            <InitiateMultipartUploadResult{namespace}>
                <Bucket>example</Bucket><Key>object</Key>
                <UploadId>Opaque_12-A.34</UploadId>
            </InitiateMultipartUploadResult>"#
        );
        assert_eq!(initiation(&start)?, "Opaque_12-A.34");
        for tag in [r#""opaque-v2-17""#, "&quot;opaque-v2-17&quot;"] {
            let end = format!(
                r#"<CompleteMultipartUploadResult{namespace}>
                    <Bucket>example</Bucket><Key>object</Key>
                    <ETag>{tag}</ETag>
                </CompleteMultipartUploadResult>"#
            );
            assert_eq!(completion(&end)?, r#""opaque-v2-17""#);
        }
    }
    Ok(())
}

#[test]
fn http_200_can_contain_an_s3_error() {
    for namespace in ["", NS] {
        let xml = format!(
            "  \n<Error{namespace}><Code>InternalError</Code><Message>{CANARY}</Message>\
             <RequestId>{CANARY}</RequestId></Error>"
        );
        reject(completion(&xml));
        reject(initiation(&xml));
    }
}

#[test]
fn missing_fields_and_truncated_documents_fail_without_disclosing_xml() {
    for xml in [
        format!(
            "<CompleteMultipartUploadResult><Key>{CANARY}</Key></CompleteMultipartUploadResult>"
        ),
        format!(r#"<CompleteMultipartUploadResult><ETag>"{CANARY}"</ETag>"#),
        format!(
            "<CompleteMultipartUploadResult><ETag>{CANARY}</ETag></CompleteMultipartUploadResult>"
        ),
    ] {
        reject(completion(&xml));
    }
    for xml in [
        format!(
            "<InitiateMultipartUploadResult><Key>{CANARY}</Key></InitiateMultipartUploadResult>"
        ),
        format!("<InitiateMultipartUploadResult><UploadId>{CANARY}</UploadId>"),
    ] {
        reject(initiation(&xml));
    }
}
