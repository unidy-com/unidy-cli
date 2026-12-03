//! This computer's own keychain and keys, through the handler as unidy uses it. On Windows it
//! runs always (the Credential Manager and the key store ask nothing); on Linux only with
//! UNIDY_TEST_KEYRING=1, where a Secret Service with an unlocked default keyring is running.
//! It opens no dialog and never touches the clipboard.
use base64::Engine;
use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use p256::ecdsa::signature::Verifier;
use p256::ecdsa::{Signature, VerifyingKey};
use serde_json::{Value, json};

#[cfg(target_os = "linux")]
use crate::linux as platform;
#[cfg(windows)]
use crate::windows as platform;

fn ask(h: &mut crate::Handler, request: Value) -> Value {
    serde_json::from_str(&h.answer(request.to_string().as_bytes())).unwrap()
}

#[test]
fn keeps_items_and_signs_with_keys_on_this_computer() {
    if cfg!(target_os = "linux") && std::env::var_os("UNIDY_TEST_KEYRING").is_none() {
        return;
    }
    let mut h = platform::handler();
    let hello = ask(&mut h, json!({"id": 1, "op": "hello"}));
    assert_eq!(hello["keychain"], json!(true), "{hello}");
    assert_eq!(hello["approvals"], json!(false));

    let mut random = [0u8; 6];
    getrandom::fill(&mut random).unwrap();
    let name = format!("test.{}", random.iter().map(|b| format!("{b:02x}")).collect::<String>());

    let secret = STANDARD.encode([0u8, 255, 10, 13, 0, 7]);
    assert_eq!(ask(&mut h, json!({"id": 2, "op": "item.get", "name": name}))["error"], json!("not_found"));
    assert_eq!(
        ask(&mut h, json!({"id": 3, "op": "item.set", "name": name, "value": "b2xk"}))["ok"],
        json!(true)
    );
    assert_eq!(
        ask(&mut h, json!({"id": 4, "op": "item.set", "name": name, "value": secret}))["ok"],
        json!(true)
    );
    assert_eq!(ask(&mut h, json!({"id": 5, "op": "item.get", "name": name}))["value"], json!(secret));
    // A second helper reads what the first kept.
    assert_eq!(
        ask(&mut platform::handler(), json!({"id": 6, "op": "item.get", "name": name}))["value"],
        json!(secret)
    );
    assert_eq!(ask(&mut h, json!({"id": 7, "op": "item.delete", "name": name}))["ok"], json!(true));
    assert_eq!(ask(&mut h, json!({"id": 8, "op": "item.delete", "name": name}))["error"], json!("not_found"));

    let created = ask(&mut h, json!({"id": 9, "op": "key.create", "name": name}));
    assert_eq!(created["ok"], json!(true), "{created}");
    assert_eq!(created["hardware"], hello["hardwareKeys"]);
    assert_eq!(ask(&mut h, json!({"id": 10, "op": "key.create", "name": name}))["error"], json!("exists"));
    let coordinate = |k: &str| URL_SAFE_NO_PAD.decode(created[k].as_str().unwrap()).unwrap();
    let point = [vec![4u8], coordinate("x"), coordinate("y")].concat();
    let message = b"core's challenge";
    let signed = ask(&mut h, json!({"id": 11, "op": "key.sign", "name": name, "message": STANDARD.encode(message)}));
    let signature = Signature::from_slice(&URL_SAFE_NO_PAD.decode(signed["signature"].as_str().unwrap()).unwrap()).unwrap();
    VerifyingKey::from_sec1_bytes(&point).unwrap().verify(message, &signature).unwrap();
    assert_eq!(ask(&mut h, json!({"id": 12, "op": "key.public", "name": name}))["x"], created["x"]);
    assert_eq!(ask(&mut h, json!({"id": 13, "op": "key.delete", "name": name}))["ok"], json!(true));
    assert_eq!(
        ask(&mut h, json!({"id": 14, "op": "key.sign", "name": name, "message": "bQ=="}))["error"],
        json!("not_found")
    );
    assert_eq!(ask(&mut h, json!({"id": 15, "op": "key.public", "name": name}))["error"], json!("not_found"));
}
