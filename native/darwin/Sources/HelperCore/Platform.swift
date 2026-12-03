import AppKit
import Foundation
import LocalAuthentication
import Security

let service = "com.unidy.cli"

// unidy's items in the data-protection keychain: on this Mac only, only while it is unlocked,
// never synchronised to iCloud, and readable only by programs signed into unidy's access group.
public struct Keychain: ItemStore {
  public init() {}

  // Whether this copy of the helper may use the keychain: false when it is not signed with unidy's
  // access group, as in a development build.
  public var available: Bool {
    let probe = "probe"
    do {
      try set(probe, Data(), presence: false)
      try delete(probe)
      return true
    } catch {
      return false
    }
  }

  public func set(_ name: String, _ value: Data, presence: Bool) throws(HelperError) {
    var flags: SecAccessControlCreateFlags = []
    if presence { flags.insert(.userPresence) }
    guard let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, flags, nil) else {
      throw .failed
    }
    let status = SecItemDelete(base(name) as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else { throw mapped(status) }
    var add = base(name)
    add[kSecValueData as String] = value
    add[kSecAttrAccessControl as String] = access
    let added = SecItemAdd(add as CFDictionary, nil)
    guard added == errSecSuccess else { throw mapped(added) }
  }

  public func get(_ name: String, reason: String?) throws(HelperError) -> Data {
    var query = base(name)
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    query[kSecUseAuthenticationContext as String] = context(reason)
    var out: CFTypeRef?
    let status = SecItemCopyMatching(query as CFDictionary, &out)
    guard status == errSecSuccess, let data = out as? Data else { throw mapped(status) }
    return data
  }

  public func delete(_ name: String) throws(HelperError) {
    let status = SecItemDelete(base(name) as CFDictionary)
    guard status == errSecSuccess else { throw mapped(status) }
  }

  func base(_ name: String) -> [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: name,
      kSecAttrSynchronizable as String: false,
      kSecUseDataProtectionKeychain as String: true,
    ]
  }

  func mapped(_ status: OSStatus) -> HelperError {
    switch status {
    case errSecItemNotFound: .notFound
    case errSecDuplicateItem: .exists
    case errSecUserCanceled, errSecAuthFailed: .denied
    case errSecMissingEntitlement, errSecNotAvailable, errSecInteractionNotAllowed, errSecNoSuchKeychain: .unavailable
    default: .failed
    }
  }
}

// Touch ID, or the person's password when there is no Touch ID or it fails.
public struct LocalPresence: Presence {
  public init() {}

  public var available: Bool { LAContext().canEvaluatePolicy(.deviceOwnerAuthentication, error: nil) }

  public func confirm(reason: String) throws(HelperError) {
    let outcome = Outcome()
    let done = DispatchSemaphore(value: 0)
    LAContext().evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) { ok, error in
      outcome.set(ok ? nil : presenceError(error ?? LAError(.authenticationFailed)))
      done.signal()
    }
    done.wait()
    if let error = outcome.error { throw error }
  }
}

final class Outcome: @unchecked Sendable {
  private let lock = NSLock()
  private var value: HelperError?
  var error: HelperError? { lock.withLock { value } }
  func set(_ error: HelperError?) { lock.withLock { value = error } }
}

func context(_ reason: String?) -> LAContext {
  let context = LAContext()
  if let reason { context.localizedReason = reason }
  return context
}

func presenceError(_ error: Error) -> HelperError {
  switch (error as? LAError)?.code {
  case .userCancel, .systemCancel, .appCancel, .authenticationFailed, .userFallback: .denied
  case .passcodeNotSet, .biometryNotAvailable, .notInteractive: .unavailable
  default: .failed
  }
}

// A pasteboard, as the helper uses it: the general one, or a fake in tests.
public protocol Board: AnyObject {
  var changeCount: Int { get }
  // Empties it for new contents, kept on this Mac only when asked: no Handoff to the person's
  // iPhone or iPad, where nothing would clear it. Answers the new change count.
  func prepare(currentHostOnly: Bool) -> Int
  func write(_ item: NSPasteboardItem) -> Bool
  func clear()
}

extension NSPasteboard: Board {
  public func prepare(currentHostOnly: Bool) -> Int { prepareForNewContents(with: currentHostOnly ? .currentHostOnly : []) }
  public func write(_ item: NSPasteboardItem) -> Bool { writeObjects([item]) }
  public func clear() { clearContents() }
}

// The general pasteboard, on this Mac only (never Universal Clipboard), with the markers clipboard
// managers honour (nspasteboard.org): concealed, so no history keeps it, and transient. A detached
// copy of the helper clears it later, only if nothing was copied since (the pasteboard's change
// count is still the one it set).
public struct Pasteboard: Clipboard {
  let board: Board
  let clearer: (Int, Int) throws(HelperError) -> Void

  public init(board: Board = NSPasteboard.general, clearer: @escaping (Int, Int) throws(HelperError) -> Void) {
    self.board = board
    self.clearer = clearer
  }

  public func copySecret(_ value: Data, clearAfter seconds: Int) throws(HelperError) {
    guard let string = String(data: value, encoding: .utf8) else { throw .badRequest("value") }
    _ = board.prepare(currentHostOnly: true)
    let item = NSPasteboardItem()
    item.setString(string, forType: .string)
    item.setData(Data(), forType: Pasteboard.concealed)
    item.setData(Data(), forType: Pasteboard.transient)
    guard board.write(item) else { throw .failed }
    try clearer(board.changeCount, seconds)
  }

  static let concealed = NSPasteboard.PasteboardType("org.nspasteboard.ConcealedType")
  static let transient = NSPasteboard.PasteboardType("org.nspasteboard.TransientType")

  // Run by the detached clearer: waits, then clears only what the helper set.
  public static func clear(_ board: Board = NSPasteboard.general, ifStill changeCount: Int, after seconds: Int) {
    Thread.sleep(forTimeInterval: TimeInterval(seconds))
    if board.changeCount == changeCount { board.clear() }
  }
}
