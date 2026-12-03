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

// The computer's own check: Touch ID, or the person's password.
public protocol Presence {
  var available: Bool { get }
  func confirm(reason: String) throws(HelperError)
}

public protocol Clipboard {
  // Copies a secret, concealed from clipboard history, and has it cleared after `seconds` if the
  // clipboard still holds it.
  func copySecret(_ value: Data, clearAfter seconds: Int) throws(HelperError)
}
