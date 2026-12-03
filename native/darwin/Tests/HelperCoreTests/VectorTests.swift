import CryptoKit
import Foundation
import Testing

@testable import HelperCore

// native/vectors/protocol.json: the cases every helper must answer alike (the Rust helpers run the
// same file).
struct Vectors {
  static let file = URL(fileURLWithPath: #filePath)
    .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
    .appendingPathComponent("vectors/protocol.json")
  static var all: [String: Any] { try! JSONSerialization.jsonObject(with: Data(contentsOf: file)) as! [String: Any] }
  static var cases: [[String: Any]] { all["cases"] as! [[String: Any]] }
  static var names: [String] { cases.map { $0["name"] as! String } }
  static var statementKey: Data {
    Data(base64Encoded: (all["statementKey"] as! [String: Any])["publicX963"] as! String)!
  }
}

func hex(_ s: String) -> Data {
  var data = Data()
  var i = s.startIndex
  while i < s.endIndex {
    let j = s.index(i, offsetBy: 2)
    data.append(UInt8(s[i..<j], radix: 16)!)
    i = j
  }
  return data
}

@Test func buildsTheApprovalMessageAsTheVectorsSay() {
  for v in Vectors.all["approvalMessage"] as! [[String: String]] {
    #expect(approvalMessage(nonce: hex(v["nonceHex"]!), statement: v["statement"]!) == hex(v["messageHex"]!))
  }
}

@Test(arguments: Vectors.names)
func answersAsTheVectorsSay(name: String) throws {
  let vector = Vectors.cases.first { $0["name"] as? String == name }!
  var f = Fixture()
  f.keychain = vector["keychain"] as? Bool ?? true
  f.statementKeys = vector["statementKey"] as? Bool == false ? [] : [Vectors.statementKey]
  let handler = f.handler
  var approvalKey: P256.Signing.PublicKey?
  for step in vector["steps"] as! [[String: Any]] {
    let request = step["request"] as! [String: Any]
    let raw = handler.answer(line: try JSONSerialization.data(withJSONObject: request))
    let answer = try JSONSerialization.jsonObject(with: raw) as! [String: Any]
    let label = "\(name): \(request["op"] ?? "")"
    if let error = step["error"] as? String {
      #expect(answer["error"] as? String == error, "\(label)")
      continue
    }
    #expect(answer["ok"] as? Bool == true, "\(label) answered \(answer)")
    if let value = step["value"] as? String { #expect(answer["value"] as? String == value, "\(label)") }
    if request["op"] as? String == "approval.create", let x = answer["x"] as? String, let y = answer["y"] as? String {
      approvalKey = try P256.Signing.PublicKey(x963Representation: Data([0x04]) + Data(base64urlEncoded: x)! + Data(base64urlEncoded: y)!)
    }
    if let index = step["verifiesOver"] as? Int {
      let v = (Vectors.all["approvalMessage"] as! [[String: String]])[index]
      let signature = try P256.Signing.ECDSASignature(rawRepresentation: Data(base64urlEncoded: answer["signature"] as! String)!)
      #expect(try #require(approvalKey).isValidSignature(signature, for: hex(v["messageHex"]!)), "\(label)")
    }
  }
}
