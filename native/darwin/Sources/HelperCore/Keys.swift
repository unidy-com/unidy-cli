import CryptoKit
import Foundation
import Security

// P-256 keys in the Secure Enclave: what is kept is a blob that only this Mac's Secure Enclave can
// use. The private key never exists outside it.
public struct EnclaveKeys: KeyMaker {
  public init() {}
  public var hardware: Bool { true }

  public func make(presence: Bool) throws(HelperError) -> Data {
    var flags: SecAccessControlCreateFlags = [.privateKeyUsage]
    if presence { flags.insert(.userPresence) }
    guard let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, flags, nil) else {
      throw .failed
    }
    do { return try SecureEnclave.P256.Signing.PrivateKey(accessControl: access).dataRepresentation } catch { throw .unavailable }
  }

  public func publicKey(_ kept: Data) throws(HelperError) -> Data {
    do { return try SecureEnclave.P256.Signing.PrivateKey(dataRepresentation: kept).publicKey.x963Representation } catch {
      throw .failed
    }
  }

  public func sign(_ kept: Data, _ message: Data, reason: String?) throws(HelperError) -> Data {
    do {
      let key = try SecureEnclave.P256.Signing.PrivateKey(dataRepresentation: kept, authenticationContext: context(reason))
      return try key.signature(for: message).rawRepresentation
    } catch {
      throw presenceError(error)
    }
  }
}

// P-256 keys in software, for a Mac without a Secure Enclave: kept only in the keychain.
public struct SoftwareKeys: KeyMaker {
  public init() {}
  public var hardware: Bool { false }

  public func make(presence: Bool) throws(HelperError) -> Data { P256.Signing.PrivateKey().rawRepresentation }

  public func publicKey(_ kept: Data) throws(HelperError) -> Data {
    do { return try P256.Signing.PrivateKey(rawRepresentation: kept).publicKey.x963Representation } catch { throw .failed }
  }

  public func sign(_ kept: Data, _ message: Data, reason: String?) throws(HelperError) -> Data {
    do { return try P256.Signing.PrivateKey(rawRepresentation: kept).signature(for: message).rawRepresentation } catch {
      throw .failed
    }
  }
}
