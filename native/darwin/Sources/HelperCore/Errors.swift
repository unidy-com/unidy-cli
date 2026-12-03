// The errors the helper answers. Each is a code for unidy, never a secret or a system message.
public enum HelperError: Error, Equatable {
  case notFound
  case exists
  case denied
  case untrusted
  case unavailable
  case badRequest(String)
  case failed

  public var code: String {
    switch self {
    case .notFound: "not_found"
    case .exists: "exists"
    case .denied: "denied"
    case .untrusted: "untrusted"
    case .unavailable: "unavailable"
    case .badRequest: "bad_request"
    case .failed: "failed"
    }
  }
}
