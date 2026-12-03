import CryptoKit
import Foundation

public let protocolVersion = 1

// Answers one request of the protocol (native/PROTOCOL.md). Every request is a JSON object with an
// id and an op; every answer has the same id and ok, then the result or an error code.
public final class Handler {
  let platform: String
  let items: ItemStore
  let keys: KeyMaker
  let presence: Presence
  let clipboard: Clipboard
  let keychain: Bool
  // Core's statement keys, pinned in the signed bundle: an approval shows only what core signed.
  let statementKeys: [P256.Signing.PublicKey]
  // Once set, by `restrict`, every item and key name must start with it, and the clipboard is
  // closed, for as long as this helper runs: unidy mcp's own helper (A1).
  var prefix: String?

  public init(
    platform: String, keychain: Bool, items: ItemStore, keys: KeyMaker, presence: Presence, clipboard: Clipboard,
    statementKeys: [Data]
  ) {
    self.statementKeys = statementKeys.compactMap { try? P256.Signing.PublicKey(x963Representation: $0) }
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
    let named = op.hasPrefix("item.") || op.hasPrefix("key.") || op.hasPrefix("approval") || op == "approve"
    // The restriction answers first, whatever this computer offers.
    if named, prefix != nil { _ = try allowed(r.name()) }
    if named, !keychain { throw .unavailable }
    switch op {
    case "restrict":
      let wanted = try r.string("prefix")
      guard prefix == nil, wanted.hasSuffix("."), wanted.count > 1, Request.plain(String(wanted.dropLast())) else {
        throw .badRequest("prefix")
      }
      prefix = wanted
      return [:]
    case "hello":
      return [
        "protocol": protocolVersion, "platform": platform, "keychain": keychain,
        "hardwareKeys": keys.hardware, "presence": presence.available,
        // Approvals of core's statements on this computer: otherwise unidy asks in the Unidy app.
        "approvals": keychain && !statementKeys.isEmpty && presence.available,
      ]
    case "item.set":
      try items.set(itemName(try allowed(r.name())), try r.bytes("value"), presence: r.flag("presence"))
      return [:]
    case "item.get":
      return ["value": try items.get(itemName(try allowed(r.name())), reason: try r.optionalString("reason")).base64EncodedString()]
    case "item.delete":
      try items.delete(itemName(try allowed(r.name())))
      return [:]
    case "key.create":
      let name = try allowed(r.name())
      if (try? items.get(publicName(name), reason: nil)) != nil { throw .exists }
      let presence = r.flag("presence")
      let kept = try keys.make(presence: presence)
      let point = try keys.publicKey(kept)
      // A Secure Enclave key asks the person itself; a software key is asked for through its item.
      try items.set(keyName(name), kept, presence: presence && !keys.hardware)
      try items.set(publicName(name), point, presence: false)
      return try describe(point)
    case "key.public":
      return try describe(try items.get(publicName(try allowed(r.name())), reason: nil))
    case "key.sign":
      let reason = try r.optionalString("reason")
      let kept = try items.get(keyName(try allowed(r.name())), reason: reason)
      return ["signature": base64url(try keys.sign(kept, try r.bytes("message"), reason: reason))]
    case "key.delete":
      let name = try allowed(r.name())
      try items.delete(keyName(name))
      try? items.delete(publicName(name))
      return [:]
    case "approval.create":
      let name = try allowed(r.name())
      if (try? items.get(approvalPublicName(name), reason: nil)) != nil { throw .exists }
      let kept = try keys.make(presence: true)
      let point = try keys.publicKey(kept)
      try items.set(approvalName(name), kept, presence: !keys.hardware)
      try items.set(approvalPublicName(name), point, presence: false)
      return try describe(point)
    case "approval.public":
      return try describe(try items.get(approvalPublicName(try allowed(r.name())), reason: nil))
    case "approval.delete":
      let name = try allowed(r.name())
      try items.delete(approvalName(name))
      try? items.delete(approvalPublicName(name))
      return [:]
    case "approve":
      return try approve(r)
    case "clipboard.copy":
      guard prefix == nil else { throw .badRequest("op") }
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

  // Signs core's statement with an approval key, after the person's check shows that statement
  // word for word; only when core's pinned key signed the same statement and nonce.
  func approve(_ r: Request) throws(HelperError) -> [String: Any] {
    let name = try allowed(r.name())
    let statement = try r.string("statement")
    guard statement.count <= 400, !statement.unicodeScalars.contains(where: { CharacterSet.controlCharacters.contains($0) }) else {
      throw .badRequest("statement")
    }
    let nonce = try r.bytes("nonce")
    guard nonce.count == 32 else { throw .badRequest("nonce") }
    guard let coreSignature = Data(base64urlEncoded: try r.string("signature")),
      let signature = try? P256.Signing.ECDSASignature(rawRepresentation: coreSignature)
    else { throw .badRequest("signature") }
    if statementKeys.isEmpty { throw .unavailable }
    let message = approvalMessage(nonce: nonce, statement: statement)
    guard statementKeys.contains(where: { $0.isValidSignature(signature, for: message) }) else { throw .untrusted }
    let kept = try items.get(approvalName(name), reason: statement)
    return ["signature": base64url(try keys.sign(kept, message, reason: statement))]
  }

  func allowed(_ name: String) throws(HelperError) -> String {
    if let prefix, !name.hasPrefix(prefix) { throw .badRequest("name") }
    return name
  }

  func itemName(_ name: String) -> String { "item:\(name)" }
  func keyName(_ name: String) -> String { "key:\(name)" }
  func publicName(_ name: String) -> String { "pub:\(name)" }
  func approvalName(_ name: String) -> String { "approval:\(name)" }
  func approvalPublicName(_ name: String) -> String { "approval-pub:\(name)" }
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
    guard Request.plain(v) else { throw .badRequest("name") }
    return v
  }

  static func plain(_ v: String) -> Bool {
    !v.isEmpty && v.count <= 64 && v.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || "-_.".contains($0)) }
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

// What core and the approval key sign: a fixed label, core's nonce and the statement's SHA-256.
public func approvalMessage(nonce: Data, statement: String) -> Data {
  Data("unidy-approval-1".utf8) + Data([0]) + nonce + Data(SHA256.hash(data: Data(statement.utf8)))
}

extension Data {
  init?(base64urlEncoded s: String) {
    var t = s.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
    while t.count % 4 != 0 { t += "=" }
    self.init(base64Encoded: t)
  }
}
