// swift-tools-version: 6.0
import PackageDescription

// unidy-helper for macOS: the keychain, the Secure Enclave key, the computer's own check (Touch ID
// or the password) and the clipboard, for unidy. No dependency beyond Apple's frameworks.
let package = Package(
  name: "unidy-helper",
  platforms: [.macOS(.v13)],
  targets: [
    .target(name: "HelperCore"),
    .executableTarget(name: "unidy-helper", dependencies: ["HelperCore"]),
    .testTarget(name: "HelperCoreTests", dependencies: ["HelperCore"]),
  ]
)
