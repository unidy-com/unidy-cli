import CryptoKit
import Foundation
import Testing

@testable import HelperCore

final class MemoryItems: ItemStore {
  var items: [String: (Data, Bool)] = [:]
  var reasons: [String?] = []
  var read: [String] = []
  func set(_ name: String, _ value: Data, presence: Bool) throws(HelperError) { items[name] = (value, presence) }
  func get(_ name: String, reason: String?) throws(HelperError) -> Data {
    reasons.append(reason)
    read.append(name)
    guard let item = items[name] else { throw .notFound }
    return item.0
  }
  func delete(_ name: String) throws(HelperError) {
    guard items.removeValue(forKey: name) != nil else { throw .notFound }
  }
}

final class FakePresence: Presence {
  var answer: HelperError?
  var asked: [String] = []
  var available: Bool { true }
  func confirm(reason: String) throws(HelperError) {
    asked.append(reason)
    if let answer { throw answer }
  }
}

final class FakeClipboard: Clipboard {
  var copied: [(Data, Int)] = []
  func copySecret(_ value: Data, clearAfter seconds: Int) throws(HelperError) { copied.append((value, seconds)) }
}

struct Fixture {
  var keychain = true
  let items = MemoryItems()
  let presence = FakePresence()
  let clipboard = FakeClipboard()
  var handler: Handler {
    Handler(platform: "darwin", keychain: keychain, items: items, keys: SoftwareKeys(), presence: presence, clipboard: clipboard)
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

@Test func confirmsWithThePersonAndSaysWhenTheyDecline() {
  let f = Fixture()
  #expect(f.ask(["id": 1, "op": "presence", "reason": "share Lease 2026 with Joseph"])["ok"] as? Bool == true)
  f.presence.answer = .denied
  #expect(f.ask(["id": 2, "op": "presence", "reason": "share"])["error"] as? String == "denied")
  #expect(f.presence.asked == ["share Lease 2026 with Joseph", "share"])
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
  #"{"id":1,"op":"presence"}"#,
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

extension Data {
  init?(base64urlEncoded s: String) {
    var t = s.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
    while t.count % 4 != 0 { t += "=" }
    self.init(base64Encoded: t)
  }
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
