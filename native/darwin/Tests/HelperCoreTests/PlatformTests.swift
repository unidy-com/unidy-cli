import AppKit
import CryptoKit
import Foundation
import Testing

@testable import HelperCore

// On a private pasteboard, never the person's own clipboard.
@Suite(.serialized) struct PasteboardTests {
  let board = NSPasteboard(name: NSPasteboard.Name("com.unidy.cli.test.\(UUID().uuidString)"))

  @Test func copiesTheSecretMarkedConcealedAndTransient() throws {
    var cleared: [(Int, Int)] = []
    try Pasteboard(board: board, clearer: { cleared.append(($0, $1)) }).copySecret(Data("123456".utf8), clearAfter: 20)
    #expect(board.string(forType: .string) == "123456")
    let types = board.pasteboardItems?.first?.types ?? []
    #expect(types.contains(Pasteboard.concealed))
    #expect(types.contains(Pasteboard.transient))
    #expect(cleared.first?.0 == board.changeCount)
    #expect(cleared.first?.1 == 20)
    board.releaseGlobally()
  }

  @Test func clearsWhatItSet() throws {
    var count = 0
    try Pasteboard(board: board, clearer: { c, _ in count = c }).copySecret(Data("123456".utf8), clearAfter: 1)
    Pasteboard.clear(board, ifStill: count, after: 0)
    #expect(board.string(forType: .string) == nil)
    board.releaseGlobally()
  }

  @Test func leavesWhatThePersonCopiedSince() throws {
    var count = 0
    try Pasteboard(board: board, clearer: { c, _ in count = c }).copySecret(Data("123456".utf8), clearAfter: 1)
    board.clearContents()
    board.setString("the person's own text", forType: .string)
    Pasteboard.clear(board, ifStill: count, after: 0)
    #expect(board.string(forType: .string) == "the person's own text")
    board.releaseGlobally()
  }
}

final class FakeBoard: Board {
  var changeCount = 0
  var hostOnly: [Bool] = []
  var string: String?
  func prepare(currentHostOnly: Bool) -> Int {
    hostOnly.append(currentHostOnly)
    changeCount += 1
    string = nil
    return changeCount
  }
  func write(_ item: NSPasteboardItem) -> Bool {
    string = item.string(forType: .string)
    return true
  }
  func clear() { string = nil }
}

@Test func keepsTheSecretOnThisMacOnly() throws {
  let board = FakeBoard()
  try Pasteboard(board: board, clearer: { _, _ in }).copySecret(Data("123456".utf8), clearAfter: 20)
  #expect(board.hostOnly == [true])
  #expect(board.string == "123456")
}

@Test(.enabled(if: SecureEnclave.isAvailable)) func secureEnclaveKeysSignAndComeBackFromTheirBlob() throws {
  let keys = EnclaveKeys()
  let kept = try keys.make(presence: false)
  let message = Data("header.payload".utf8)
  let signature = try keys.sign(kept, message, reason: nil)
  let point = try keys.publicKey(kept)
  let key = try P256.Signing.PublicKey(x963Representation: point)
  #expect(key.isValidSignature(try P256.Signing.ECDSASignature(rawRepresentation: signature), for: message))
}
