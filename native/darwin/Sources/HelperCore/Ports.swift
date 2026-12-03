import Foundation

// Where items are kept: the keychain, or memory in tests. Names are within unidy's own service.
public protocol ItemStore {
  func set(_ name: String, _ value: Data, presence: Bool) throws(HelperError)
  func get(_ name: String, reason: String?) throws(HelperError) -> Data
  func delete(_ name: String) throws(HelperError)
}

// The P-256 keys: in the Secure Enclave where there is one, otherwise in software.
public protocol KeyMaker {
  var hardware: Bool { get }
  // Makes a key and answers what is kept to use it again: a Secure Enclave blob, useless on any
  // other computer, or the software key itself.
  func make(presence: Bool) throws(HelperError) -> Data
  func publicKey(_ kept: Data) throws(HelperError) -> Data
  func sign(_ kept: Data, _ message: Data, reason: String?) throws(HelperError) -> Data
}

// Whether the computer has its own check of the person: Touch ID, or the person's password. Keys
// and items that ask for it do so themselves; nothing asks for it on its own, since such an
// answer would reach only unidy, never core.
public protocol Presence {
  var available: Bool { get }
}

public protocol Clipboard {
  // Copies a secret, concealed from clipboard history, and has it cleared after `seconds` if the
  // clipboard still holds it.
  func copySecret(_ value: Data, clearAfter seconds: Int) throws(HelperError)
}
