//! native/vectors/protocol.json, which every helper answers alike, and what is this helper's own.
use std::cell::Cell;
use std::rc::Rc;

use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use p256::ecdsa::signature::Verifier;
use p256::ecdsa::{Signature, VerifyingKey};
use serde_json::{Value, json};

use crate::memory::{MemoryClipboard, MemoryItems};
use crate::{Account, Handler, Keys, SoftwareKeys};

fn handler(keychain: bool) -> (Handler, MemoryItems, MemoryClipboard) {
    let items = MemoryItems::default();
    let clipboard = MemoryClipboard::default();
    let h = Handler::new(
        "test",
        keychain,
        Account::default(),
        Box::new(items.clone()),
        Box::new(SoftwareKeys),
        Box::new(clipboard.clone()),
    );
    (h, items, clipboard)
}

fn ask(h: &mut Handler, request: Value) -> Value {
    serde_json::from_str(&h.answer(request.to_string().as_bytes())).unwrap()
}

#[test]
fn answers_every_shared_case() {
    let file = concat!(env!("CARGO_MANIFEST_DIR"), "/../vectors/protocol.json");
    let vectors: Value = serde_json::from_str(&std::fs::read_to_string(file).unwrap()).unwrap();
    let cases = vectors["cases"].as_array().unwrap();
    assert!(cases.len() >= 20);
    for case in cases {
        let name = case["name"].as_str().unwrap();
        let (mut h, _, _) = handler(case["keychain"].as_bool().unwrap_or(true));
        for step in case["steps"].as_array().unwrap() {
            let request = &step["request"];
            let op = request["op"].as_str().unwrap_or("");
            let answer = ask(&mut h, request.clone());
            // Approvals are the Unidy app's here: whatever the Mac answers, this helper answers
            // that it approves nothing.
            let approval = op.starts_with("approval") || op == "approve";
            let expected = if approval { Some("unavailable") } else { step["error"].as_str() };
            match expected {
                Some(code) => assert_eq!(answer["error"], json!(code), "{name}: {op} answered {answer}"),
                None => {
                    assert_eq!(answer["ok"], json!(true), "{name}: {op} answered {answer}");
                    if let Some(v) = step.get("value") {
                        assert_eq!(&answer["value"], v, "{name}: {op}");
                    }
                }
            }
        }
    }
}

#[test]
fn says_what_this_computer_offers() {
    let (mut h, _, _) = handler(true);
    let hello = ask(&mut h, json!({"id": 1, "op": "hello"}));
    assert_eq!(hello["approvals"], json!(false));
    assert_eq!(hello["presence"], json!(false));
    assert_eq!(hello["hardwareKeys"], json!(false));
    assert_eq!(hello["elevated"], json!(false));
    assert_eq!(hello["serviceAccount"], json!(false));
}

#[test]
fn signs_with_a_key_and_keeps_it_apart_from_items() {
    let (mut h, items, _) = handler(true);
    let created = ask(&mut h, json!({"id": 1, "op": "key.create", "name": "session"}));
    assert_eq!(created["hardware"], json!(false));
    let point = [
        vec![4u8],
        URL_SAFE_NO_PAD.decode(created["x"].as_str().unwrap()).unwrap(),
        URL_SAFE_NO_PAD.decode(created["y"].as_str().unwrap()).unwrap(),
    ]
    .concat();
    let message = b"core's challenge";
    let signed = ask(
        &mut h,
        json!({"id": 2, "op": "key.sign", "name": "session", "message": base64::engine::general_purpose::STANDARD.encode(message)}),
    );
    let signature = Signature::from_slice(&URL_SAFE_NO_PAD.decode(signed["signature"].as_str().unwrap()).unwrap()).unwrap();
    VerifyingKey::from_sec1_bytes(&point).unwrap().verify(message, &signature).unwrap();
    assert_eq!(ask(&mut h, json!({"id": 3, "op": "key.public", "name": "session"}))["x"], created["x"]);
    ask(&mut h, json!({"id": 4, "op": "key.delete", "name": "session"}));
    assert!(items.0.borrow().is_empty());
    assert_eq!(
        ask(&mut h, json!({"id": 5, "op": "key.sign", "name": "session", "message": "bQ=="}))["error"],
        json!("not_found")
    );
}

#[test]
fn asks_for_no_presence_it_cannot_give() {
    let (mut h, items, _) = handler(true);
    assert_eq!(
        ask(&mut h, json!({"id": 1, "op": "item.set", "name": "vault", "value": "aw==", "presence": true}))["error"],
        json!("unavailable")
    );
    assert_eq!(
        ask(&mut h, json!({"id": 2, "op": "key.create", "name": "vault", "presence": true}))["error"],
        json!("unavailable")
    );
    assert!(items.0.borrow().is_empty());
}

#[test]
fn copies_text_only_for_the_seconds_given() {
    let (mut h, _, clipboard) = handler(true);
    assert_eq!(
        ask(&mut h, json!({"id": 1, "op": "clipboard.copy", "value": "/w==", "clearAfterSeconds": 5}))["error"],
        json!("bad_request")
    );
    assert_eq!(
        ask(&mut h, json!({"id": 2, "op": "clipboard.copy", "value": "MTIzNDU2", "clearAfterSeconds": 20}))["ok"],
        json!(true)
    );
    assert_eq!(*clipboard.0.borrow(), vec![("123456".to_owned(), 20)]);
}

#[test]
fn refuses_what_is_not_a_request() {
    let (mut h, _, _) = handler(true);
    for line in ["", "[]", "{\"op\":\"hello\"}", "{\"id\":\"1\",\"op\":\"hello\"}", "not json"] {
        assert_eq!(h.answer(line.as_bytes()), r#"{"error":"bad_request","id":null,"ok":false}"#, "{line}");
    }
}

#[test]
fn serves_line_by_line_and_refuses_a_line_too_long() {
    let (mut h, _, _) = handler(true);
    let long = "x".repeat(crate::MAX_LINE + 1);
    let input = format!("{{\"id\":1,\"op\":\"hello\"}}\n{long}\n{{\"id\":2,\"op\":\"nothing\"}}\n{{\"id\":3,\"op\":\"item.get\",\"name\":\"a\"}}");
    let mut out = Vec::new();
    crate::serve(&mut h, input.as_bytes(), &mut out).unwrap();
    let answers: Vec<Value> = String::from_utf8(out).unwrap().lines().map(|l| serde_json::from_str(l).unwrap()).collect();
    assert_eq!(answers.len(), 4);
    assert_eq!(answers[0]["platform"], json!("test"));
    assert_eq!(answers[1], json!({"id": null, "ok": false, "error": "bad_request"}));
    assert_eq!(answers[2], json!({"id": 2, "ok": false, "error": "bad_request"}));
    assert_eq!(answers[3], json!({"id": 3, "ok": false, "error": "not_found"}));
}

#[test]
fn leaves_no_key_it_could_not_keep() {
    struct NoRoom;
    impl crate::Items for NoRoom {
        fn set(&self, _: &str, _: &[u8]) -> Result<(), crate::Error> {
            Err(crate::Error::Failed)
        }
        fn get(&self, _: &str) -> Result<zeroize::Zeroizing<Vec<u8>>, crate::Error> {
            Err(crate::Error::NotFound)
        }
        fn delete(&self, _: &str) -> Result<(), crate::Error> {
            Err(crate::Error::NotFound)
        }
    }
    struct Counted(Rc<Cell<u32>>);
    impl crate::Keys for Counted {
        fn hardware(&self) -> bool {
            true
        }
        fn make(&self) -> Result<zeroize::Zeroizing<Vec<u8>>, crate::Error> {
            SoftwareKeys.make()
        }
        fn in_hardware(&self, _: &[u8]) -> bool {
            true
        }
        fn public_key(&self, kept: &[u8]) -> Result<Vec<u8>, crate::Error> {
            SoftwareKeys.public_key(kept)
        }
        fn sign(&self, kept: &[u8], message: &[u8]) -> Result<Vec<u8>, crate::Error> {
            SoftwareKeys.sign(kept, message)
        }
        fn forget(&self, _: &[u8]) {
            self.0.set(self.0.get() + 1);
        }
    }
    let forgotten = Rc::new(Cell::new(0));
    let mut h = Handler::new(
        "test",
        true,
        Account::default(),
        Box::new(NoRoom),
        Box::new(Counted(forgotten.clone())),
        Box::new(MemoryClipboard::default()),
    );
    assert_eq!(ask(&mut h, json!({"id": 1, "op": "key.create", "name": "session"}))["error"], json!("failed"));
    assert_eq!(forgotten.get(), 1);
}

#[test]
fn answers_a_public_key_from_the_key_itself() {
    let (mut h, items, _) = handler(true);
    let created = ask(&mut h, json!({"id": 1, "op": "key.create", "name": "session"}));
    // Whatever else another program writes beside it, the answer is the key's own.
    assert_eq!(items.0.borrow().keys().cloned().collect::<Vec<_>>(), vec!["key:session".to_owned()]);
    let other = SoftwareKeys.public_key(&SoftwareKeys.make().unwrap()).unwrap();
    items.0.borrow_mut().insert("pub:session".to_owned(), [other, vec![1]].concat());
    let public = ask(&mut h, json!({"id": 2, "op": "key.public", "name": "session"}));
    assert_eq!((&public["x"], &public["y"], &public["hardware"]), (&created["x"], &created["y"], &json!(false)));
    assert_eq!(ask(&mut h, json!({"id": 3, "op": "key.create", "name": "session"}))["error"], json!("exists"));
}

#[test]
fn restricted_reaches_no_approval_either() {
    let (mut h, _, _) = handler(true);
    ask(&mut h, json!({"id": 1, "op": "restrict", "prefix": "mcp."}));
    assert_eq!(
        ask(&mut h, json!({"id": 2, "op": "approval.create", "name": "other"}))["error"],
        json!("bad_request")
    );
    assert_eq!(
        ask(&mut h, json!({"id": 3, "op": "approval.create", "name": "mcp.approval"}))["error"],
        json!("unavailable")
    );
}
