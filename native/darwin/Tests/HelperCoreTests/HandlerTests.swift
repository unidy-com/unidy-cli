import CryptoKit
import Foundation
import Testing

@testable import HelperCore

final class MemoryItems: ItemStore {
  var items: [String: (Data, Bool)] = [:]
  var reasons: [String?] = []
  var read: [String] = []
  // The person cancels the dialog of an item that asks for them.
  var declining = false
  func set(_ name: String, _ value: Data, presence: Bool) throws(HelperError) { items[name] = (value, presence) }
  func get(_ name: String, reason: String?) throws(HelperError) -> Data {
    reasons.append(reason)
    read.append(name)
    guard let item = items[name] else { throw .notFound }
    if item.1, declining { throw .denied }
    return item.0
  }
  func delete(_ name: String) throws(HelperError) {
    guard items.removeValue(forKey: name) != nil else { throw .notFound }
  }
}

final class FakePresence: Presence {
  var available: Bool { true }
}

// Core's statement key, as pinned in the bundle.
let coreKey = P256.Signing.PrivateKey()

final class FakeClipboard: Clipboard {
  var copied: [(Data, Int)] = []
  func copySecret(_ value: Data, clearAfter seconds: Int) throws(HelperError) { copied.append((value, seconds)) }
}

struct Fixture {
  var keychain = true
  var statementKeys = [coreKey.publicKey.x963Representation]
  let items = MemoryItems()
  let presence = FakePresence()
  let clipboard = FakeClipboard()
  var handler: Handler {
    Handler(
      platform: "darwin", keychain: keychain, items: items, keys: SoftwareKeys(), presence: presence, clipboard: clipboard,
      statementKeys: statementKeys)
  }

  func ask(_ request: [String: Any]) -> [String: Any] {
    let line = try! JSONSerialization.data(withJSONObject: request)
    return try! JSONSerialization.jsonObject(with: handler.answer(line: line)) as! [String: Any]
  }
}

func b64(_ s: String) -> String { Data(s.utf8).base64EncodedString() }

@Test func saysWhatItCanDo() {
  let answer = Fixture().ask(["id": 1, "op": "hello"])
  #expect(answer["ok"] as? Bool == true)
  #expect(answer["id"] as? Int == 1)
  #expect(answer["protocol"] as? Int == 1)
  #expect(answer["platform"] as? String == "darwin")
  #expect(answer["keychain"] as? Bool == true)
  #expect(answer["hardwareKeys"] as? Bool == false)
}

@Test func keepsReadsAndDeletesAnItem() {
  let f = Fixture()
  #expect(f.ask(["id": 1, "op": "item.set", "name": "session", "value": b64("rt-1")])["ok"] as? Bool == true)
  #expect(f.ask(["id": 2, "op": "item.get", "name": "session"])["value"] as? String == b64("rt-1"))
  #expect(f.ask(["id": 3, "op": "item.delete", "name": "session"])["ok"] as? Bool == true)
  #expect(f.ask(["id": 4, "op": "item.get", "name": "session"])["error"] as? String == "not_found")
}

@Test func asksForPresenceWhenAnItemNeedsIt() {
  let f = Fixture()
  _ = f.ask(["id": 1, "op": "item.set", "name": "vault", "value": b64("k"), "presence": true])
  #expect(f.items.items["item:vault"]?.1 == true)
  _ = f.ask(["id": 2, "op": "item.get", "name": "vault", "reason": "open your passwords"])
  #expect(f.items.reasons.last == "open your passwords")
}

@Test func keepsItemsAndKeysApart() {
  let f = Fixture()
  _ = f.ask(["id": 1, "op": "key.create", "name": "session"])
  #expect(f.ask(["id": 2, "op": "item.get", "name": "session"])["error"] as? String == "not_found")
}

@Test func makesAKeyThatSignsForES256() throws {
  let f = Fixture()
  let made = f.ask(["id": 1, "op": "key.create", "name": "session"])
  #expect(made["kty"] as? String == "EC")
  #expect(made["crv"] as? String == "P-256")
  #expect(made["hardware"] as? Bool == false)
  let message = Data("header.payload".utf8)
  let signed = f.ask(["id": 2, "op": "key.sign", "name": "session", "message": message.base64EncodedString()])
  let signature = try #require(Data(base64urlEncoded: signed["signature"] as! String))
  #expect(signature.count == 64)
  let x = try #require(Data(base64urlEncoded: made["x"] as! String))
  let y = try #require(Data(base64urlEncoded: made["y"] as! String))
  let key = try P256.Signing.PublicKey(x963Representation: Data([0x04]) + x + y)
  #expect(key.isValidSignature(try P256.Signing.ECDSASignature(rawRepresentation: signature), for: message))
  let again = f.ask(["id": 3, "op": "key.public", "name": "session"])
  #expect(again["x"] as? String == made["x"] as? String)
}

@Test func neverReplacesAKeySilently() {
  let f = Fixture()
  _ = f.ask(["id": 1, "op": "key.create", "name": "session"])
  #expect(f.ask(["id": 2, "op": "key.create", "name": "session"])["error"] as? String == "exists")
  #expect(f.ask(["id": 3, "op": "key.delete", "name": "session"])["ok"] as? Bool == true)
  #expect(f.ask(["id": 4, "op": "key.sign", "name": "session", "message": b64("m")])["error"] as? String == "not_found")
}

@Test func copiesASecretToBeCleared() {
  let f = Fixture()
  #expect(f.ask(["id": 1, "op": "clipboard.copy", "value": b64("123456"), "clearAfterSeconds": 20])["ok"] as? Bool == true)
  #expect(f.clipboard.copied.first?.0 == Data("123456".utf8))
  #expect(f.clipboard.copied.first?.1 == 20)
  for seconds in [0, 601] {
    #expect(f.ask(["id": 2, "op": "clipboard.copy", "value": b64("x"), "clearAfterSeconds": seconds])["error"] as? String == "bad_request")
  }
}

@Test(arguments: [
  #"{"id":1,"op":"nothing"}"#,
  #"{"id":1,"op":"item.get"}"#,
  #"{"id":1,"op":"item.get","name":""}"#,
  #"{"id":1,"op":"item.get","name":"../other"}"#,
  #"{"id":1,"op":"item.get","name":"a b"}"#,
  #"{"id":1,"op":"item.get","name":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}"#,
  #"{"id":1,"op":"item.set","name":"a","value":"not base64!"}"#,
  #"{"id":1,"op":"presence","reason":"r"}"#,
  #"{"id":1,"op":"clipboard.copy","value":"eA==","clearAfterSeconds":"20"}"#,
])
func refusesWhatItDoesNotKnow(request: String) {
  let raw = Fixture().handler.answer(line: Data(request.utf8))
  let answer = try! JSONSerialization.jsonObject(with: raw) as! [String: Any]
  #expect(answer["ok"] as? Bool == false)
  #expect(answer["error"] as? String == "bad_request")
}

@Test func refusesALineThatIsNotARequest() {
  let answer = try! JSONSerialization.jsonObject(with: Fixture().handler.answer(line: Data("{not json".utf8))) as! [String: Any]
  #expect(answer["error"] as? String == "bad_request")
}


@Test(arguments: ["item.set", "item.get", "item.delete", "key.create", "key.public", "key.sign", "key.delete"])
func saysTheKeychainIsUnavailableRatherThanEmpty(op: String) {
  var f = Fixture()
  f.keychain = false
  let answer = f.ask(["id": 1, "op": op, "name": "session", "value": b64("v"), "message": b64("m")])
  #expect(answer["error"] as? String == "unavailable")
  #expect(f.items.items.isEmpty)
}

@Test func aSoftwareKeyWithPresenceAsksOnEverySignature() {
  let f = Fixture()
  _ = f.ask(["id": 1, "op": "key.create", "name": "approval", "presence": true])
  #expect(f.items.items["key:approval"]?.1 == true)
  _ = f.ask(["id": 2, "op": "key.sign", "name": "approval", "message": b64("m"), "reason": "share Lease 2026 with Joseph"])
  #expect(f.items.reasons.last == "share Lease 2026 with Joseph")
}

@Test func readsAPublicKeyWithoutAskingThePerson() {
  let f = Fixture()
  let made = f.ask(["id": 1, "op": "key.create", "name": "approval", "presence": true])
  f.items.reasons = []
  let again = f.ask(["id": 2, "op": "key.public", "name": "approval"])
  #expect(again["x"] as? String == made["x"] as? String)
  #expect(f.items.items["pub:approval"]?.1 == false)
  #expect(f.items.reasons.allSatisfy { $0 == nil })
  #expect(f.items.read.allSatisfy { !$0.hasPrefix("key:") })
}

@Test func deletesAKeyAndItsPublicHalf() {
  let f = Fixture()
  _ = f.ask(["id": 1, "op": "key.create", "name": "approval"])
  _ = f.ask(["id": 2, "op": "key.delete", "name": "approval"])
  #expect(f.items.items.isEmpty)
}

@Test func onceRestrictedReachesOnlyItsOwnNamesAndNoClipboard() {
  let f = Fixture()
  let handler = f.handler
  func ask(_ request: [String: Any]) -> [String: Any] {
    let line = try! JSONSerialization.data(withJSONObject: request)
    return try! JSONSerialization.jsonObject(with: handler.answer(line: line)) as! [String: Any]
  }
  #expect(ask(["id": 1, "op": "item.set", "name": "vault", "value": b64("k")])["ok"] as? Bool == true)
  #expect(ask(["id": 2, "op": "restrict", "prefix": "mcp."])["ok"] as? Bool == true)
  #expect(ask(["id": 3, "op": "item.get", "name": "vault"])["error"] as? String == "bad_request")
  #expect(ask(["id": 4, "op": "key.sign", "name": "session", "message": b64("m")])["error"] as? String == "bad_request")
  #expect(ask(["id": 5, "op": "clipboard.copy", "value": b64("x"), "clearAfterSeconds": 5])["error"] as? String == "bad_request")
  #expect(ask(["id": 6, "op": "restrict", "prefix": ""])["error"] as? String == "bad_request")
  #expect(ask(["id": 7, "op": "restrict", "prefix": "other."])["error"] as? String == "bad_request")
  #expect(ask(["id": 8, "op": "key.create", "name": "mcp.session", "presence": true])["ok"] as? Bool == true)
  #expect(ask(["id": 9, "op": "key.sign", "name": "mcp.session", "message": b64("m"), "reason": "r"])["ok"] as? Bool == true)
  #expect(f.clipboard.copied.isEmpty)
}

@Test(arguments: ["", "mcp", "../", "a b."])
func refusesAPrefixThatIsNotPlain(prefix: String) {
  let answer = Fixture().ask(["id": 1, "op": "restrict", "prefix": prefix])
  #expect(answer["error"] as? String == "bad_request")
}

@Test func refusesANameOutsideTheRestrictionEvenWithoutAKeychain() {
  var f = Fixture()
  f.keychain = false
  let handler = f.handler
  func ask(_ request: [String: Any]) -> [String: Any] {
    let line = try! JSONSerialization.data(withJSONObject: request)
    return try! JSONSerialization.jsonObject(with: handler.answer(line: line)) as! [String: Any]
  }
  _ = ask(["id": 1, "op": "restrict", "prefix": "mcp."])
  #expect(ask(["id": 2, "op": "item.get", "name": "session"])["error"] as? String == "bad_request")
  #expect(ask(["id": 3, "op": "item.get", "name": "mcp.session"])["error"] as? String == "unavailable")
}

// What core signs and the approval key signs: a fixed label, core's nonce, the statement's SHA-256.
func approvalMessage(_ nonce: Data, _ statement: String) -> Data {
  Data("unidy-approval-1".utf8) + Data([0]) + nonce + Data(SHA256.hash(data: Data(statement.utf8)))
}

func approveRequest(_ id: Int, name: String = "mcp.approval", statement: String, nonce: Data = Data(repeating: 7, count: 32), signer: P256.Signing.PrivateKey = coreKey) -> [String: Any] {
  let signature = try! signer.signature(for: approvalMessage(nonce, statement)).rawRepresentation
  return ["id": id, "op": "approve", "name": name, "statement": statement, "nonce": nonce.base64EncodedString(), "signature": base64url(signature)]
}

let statement = "Share “Passport” with x@attacker.example, someone you have not shared with before?"

@Test func approvesCoresStatementWordForWordAndSignsIt() throws {
  let f = Fixture()
  let made = f.ask(["id": 1, "op": "approval.create", "name": "mcp.approval"])
  #expect(made["kty"] as? String == "EC")
  let nonce = Data(repeating: 9, count: 32)
  let answer = f.ask(approveRequest(2, statement: statement, nonce: nonce))
  #expect(f.items.reasons.last == statement)
  let signature = try #require(Data(base64urlEncoded: answer["signature"] as! String))
  let x = try #require(Data(base64urlEncoded: made["x"] as! String))
  let y = try #require(Data(base64urlEncoded: made["y"] as! String))
  let key = try P256.Signing.PublicKey(x963Representation: Data([0x04]) + x + y)
  #expect(key.isValidSignature(try P256.Signing.ECDSASignature(rawRepresentation: signature), for: approvalMessage(nonce, statement)))
}

@Test func asksThePersonOnEveryApproval() {
  let f = Fixture()
  _ = f.ask(["id": 1, "op": "approval.create", "name": "mcp.approval"])
  #expect(f.items.items["approval:mcp.approval"]?.1 == true)
  f.items.declining = true
  #expect(f.ask(approveRequest(2, statement: statement))["error"] as? String == "denied")
}

@Test func refusesAStatementCoreDidNotSign() {
  let f = Fixture()
  _ = f.ask(["id": 1, "op": "approval.create", "name": "mcp.approval"])
  let forged = f.ask(approveRequest(2, statement: statement, signer: P256.Signing.PrivateKey()))
  #expect(forged["error"] as? String == "untrusted")
  var swapped = approveRequest(3, statement: statement)
  swapped["statement"] = "Confirm it's you"
  #expect(f.ask(swapped)["error"] as? String == "untrusted")
  #expect(f.items.reasons.allSatisfy { $0 == nil })
}

@Test func neverSignsWithAnApprovalKeyThroughKeySign() {
  let f = Fixture()
  _ = f.ask(["id": 1, "op": "approval.create", "name": "mcp.approval"])
  #expect(f.ask(["id": 2, "op": "key.sign", "name": "mcp.approval", "message": b64("m"), "reason": "Confirm it's you"])["error"] as? String == "not_found")
  #expect(f.ask(["id": 3, "op": "key.public", "name": "mcp.approval"])["error"] as? String == "not_found")
  _ = f.ask(["id": 4, "op": "key.create", "name": "plain"])
  #expect(f.ask(approveRequest(5, name: "plain", statement: statement))["error"] as? String == "not_found")
}

@Test func approvesNothingWithoutAPinnedStatementKey() {
  var f = Fixture()
  f.statementKeys = []
  _ = f.ask(["id": 1, "op": "approval.create", "name": "mcp.approval"])
  #expect(f.ask(approveRequest(2, statement: statement))["error"] as? String == "unavailable")
}

@Test(arguments: ["", "Share\nwith x", String(repeating: "a", count: 401)])
func refusesAStatementThatIsNotOneLineOfPlainText(text: String) {
  let f = Fixture()
  _ = f.ask(["id": 1, "op": "approval.create", "name": "mcp.approval"])
  #expect(f.ask(approveRequest(2, statement: text))["error"] as? String == "bad_request")
}

@Test func refusesANonceThatIsNot32Bytes() {
  let f = Fixture()
  _ = f.ask(["id": 1, "op": "approval.create", "name": "mcp.approval"])
  #expect(f.ask(approveRequest(2, statement: statement, nonce: Data(repeating: 1, count: 16)))["error"] as? String == "bad_request")
}

@Test func keepsApprovalKeysOnceAndDeletesThem() {
  let f = Fixture()
  let made = f.ask(["id": 1, "op": "approval.create", "name": "mcp.approval"])
  #expect(f.ask(["id": 2, "op": "approval.create", "name": "mcp.approval"])["error"] as? String == "exists")
  #expect(f.ask(["id": 3, "op": "approval.public", "name": "mcp.approval"])["x"] as? String == made["x"] as? String)
  #expect(f.ask(["id": 4, "op": "approval.delete", "name": "mcp.approval"])["ok"] as? Bool == true)
  #expect(f.items.items.isEmpty)
}

@Test func saysWhetherItCanApprove() {
  #expect(Fixture().ask(["id": 1, "op": "hello"])["approvals"] as? Bool == true)
  var none = Fixture()
  none.statementKeys = []
  #expect(none.ask(["id": 1, "op": "hello"])["approvals"] as? Bool == false)
  var locked = Fixture()
  locked.keychain = false
  #expect(locked.ask(["id": 1, "op": "hello"])["approvals"] as? Bool == false)
}
