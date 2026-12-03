import Foundation

public let protocolVersion = 1

// Answers one request of the protocol (native/PROTOCOL.md). Every request is a JSON object with an
// id and an op; every answer has the same id and ok, then the result or an error code.
public struct Handler {
  let platform: String
  let items: ItemStore
  let keys: KeyMaker
  let presence: Presence
  let clipboard: Clipboard
  let keychain: Bool

  public init(platform: String, keychain: Bool, items: ItemStore, keys: KeyMaker, presence: Presence, clipboard: Clipboard) {
    self.platform = platform
    self.keychain = keychain
    self.items = items
    self.keys = keys
    self.presence = presence
    self.clipboard = clipboard
  }

  public func answer(line: Data) -> Data {
    guard let request = try? JSONSerialization.jsonObject(with: line) as? [String: Any],
      let id = request["id"] as? Int
    else {
      return encode(["id": NSNull(), "ok": false, "error": HelperError.badRequest("").code])
    }
    do {
      var result = try handle(Request(request))
      result["id"] = id
      result["ok"] = true
      return encode(result)
    } catch {
      return encode(["id": id, "ok": false, "error": error.code])
    }
  }

  func handle(_ r: Request) throws(HelperError) -> [String: Any] {
    let op = try r.string("op")
    if !keychain, op.hasPrefix("item.") || op.hasPrefix("key.") { throw .unavailable }
    switch op {
    case "hello":
      return [
        "protocol": protocolVersion, "platform": platform, "keychain": keychain,
        "hardwareKeys": keys.hardware, "presence": presence.available,
      ]
    case "item.set":
      try items.set(itemName(try r.name()), try r.bytes("value"), presence: r.flag("presence"))
      return [:]
    case "item.get":
      return ["value": try items.get(itemName(try r.name()), reason: try r.optionalString("reason")).base64EncodedString()]
    case "item.delete":
      try items.delete(itemName(try r.name()))
      return [:]
    case "key.create":
      let name = try r.name()
      if (try? items.get(publicName(name), reason: nil)) != nil { throw .exists }
      let presence = r.flag("presence")
      let kept = try keys.make(presence: presence)
      let point = try keys.publicKey(kept)
      // A Secure Enclave key asks the person itself; a software key is asked for through its item.
      try items.set(keyName(name), kept, presence: presence && !keys.hardware)
      try items.set(publicName(name), point, presence: false)
      return try describe(point)
    case "key.public":
      return try describe(try items.get(publicName(try r.name()), reason: nil))
    case "key.sign":
      let reason = try r.optionalString("reason")
      let kept = try items.get(keyName(try r.name()), reason: reason)
      return ["signature": base64url(try keys.sign(kept, try r.bytes("message"), reason: reason))]
    case "key.delete":
      let name = try r.name()
      try items.delete(keyName(name))
      try? items.delete(publicName(name))
      return [:]
    case "presence":
      try presence.confirm(reason: try r.string("reason"))
      return [:]
    case "clipboard.copy":
      let seconds = try r.int("clearAfterSeconds")
      guard (1...600).contains(seconds) else { throw .badRequest("clearAfterSeconds") }
      try clipboard.copySecret(try r.bytes("value"), clearAfter: seconds)
      return [:]
    default:
      throw .badRequest("op")
    }
  }

  // A public key as the x and y of a JWK (RFC 7518), and whether it lives in hardware.
  func describe(_ point: Data) throws(HelperError) -> [String: Any] {
    guard point.count == 65, point.first == 0x04 else { throw .failed }
    return [
      "kty": "EC", "crv": "P-256",
      "x": base64url(point.subdata(in: 1..<33)), "y": base64url(point.subdata(in: 33..<65)),
      "hardware": keys.hardware,
    ]
  }

  func itemName(_ name: String) -> String { "item:\(name)" }
  func keyName(_ name: String) -> String { "key:\(name)" }
  func publicName(_ name: String) -> String { "pub:\(name)" }
}

struct Request {
  let fields: [String: Any]
  init(_ fields: [String: Any]) { self.fields = fields }

  func string(_ key: String) throws(HelperError) -> String {
    guard let v = fields[key] as? String, !v.isEmpty else { throw .badRequest(key) }
    return v
  }

  func optionalString(_ key: String) throws(HelperError) -> String? {
    if fields[key] == nil { return nil }
    return try string(key)
  }

  // Names are short and plain, so no request reaches another program's items.
  func name() throws(HelperError) -> String {
    let v = try string("name")
    guard v.count <= 64, v.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || "-_.".contains($0)) }) else {
      throw .badRequest("name")
    }
    return v
  }

  func bytes(_ key: String) throws(HelperError) -> Data {
    guard let v = fields[key] as? String, let d = Data(base64Encoded: v) else { throw .badRequest(key) }
    return d
  }

  func int(_ key: String) throws(HelperError) -> Int {
    guard let v = fields[key] as? Int else { throw .badRequest(key) }
    return v
  }

  func flag(_ key: String) -> Bool { fields[key] as? Bool ?? false }
}

func encode(_ object: [String: Any]) -> Data {
  (try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])) ?? Data("{\"ok\":false,\"error\":\"failed\"}".utf8)
}

public func base64url(_ data: Data) -> String {
  data.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
    .replacingOccurrences(of: "=", with: "")
}
