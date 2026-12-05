import CryptoKit
import Darwin
import Foundation
import HelperCore

// No core dump of a process that holds secrets.
var noCore = rlimit(rlim_cur: 0, rlim_max: 0)
setrlimit(RLIMIT_CORE, &noCore)

let arguments = CommandLine.arguments

// The detached clearer: `unidy-helper clear-clipboard <change count> <seconds>`, numbers only.
if arguments.count == 4, arguments[1] == "clear-clipboard", let count = Int(arguments[2]), let seconds = Int(arguments[3]) {
  Pasteboard.clear(ifStill: count, after: seconds)
  exit(0)
}
guard arguments.count == 1 else { exit(2) }

func spawnClearer(changeCount: Int, seconds: Int) throws(HelperError) {
  var attributes = posix_spawnattr_t(nil as OpaquePointer?)
  posix_spawnattr_init(&attributes)
  defer { posix_spawnattr_destroy(&attributes) }
  // Its own session, so it outlives unidy and the terminal's signals.
  posix_spawnattr_setflags(&attributes, Int16(POSIX_SPAWN_SETSID))
  var files = posix_spawn_file_actions_t(nil as OpaquePointer?)
  posix_spawn_file_actions_init(&files)
  defer { posix_spawn_file_actions_destroy(&files) }
  for fd in Int32(0)...2 { posix_spawn_file_actions_addopen(&files, fd, "/dev/null", fd == 0 ? O_RDONLY : O_WRONLY, 0) }
  let path = Bundle.main.executablePath ?? arguments[0]
  let words: [String] = [path, "clear-clipboard", String(changeCount), String(seconds)]
  var argv: [UnsafeMutablePointer<CChar>?] = words.map { strdup($0) }
  argv.append(nil)
  defer { argv.forEach { free($0) } }
  var pid: pid_t = 0
  guard posix_spawn(&pid, path, &files, &attributes, argv, [nil]) == 0 else { throw .failed }
}

let keychain = Keychain()
let handler = Handler(
  platform: "darwin",
  keychain: keychain.available,
  items: keychain,
  keys: SecureEnclave.isAvailable ? EnclaveKeys() : SoftwareKeys(),
  presence: LocalPresence(),
  clipboard: Pasteboard(clearer: spawnClearer),
  // Core's statement keys (base64 X9.63), written into Info.plist by bundle.sh: covered by the
  // bundle's signature and by unidy's pins.
  statementKeys: (Bundle.main.object(forInfoDictionaryKey: "UnidyStatementKeys") as? [String] ?? []).compactMap {
    Data(base64Encoded: $0)
  }
)

// One request per line on stdin, one answer per line on stdout, until unidy closes stdin.
let maxLine = 1 << 20
while let line = readLine(strippingNewline: true) {
  let answer = line.utf8.count > maxLine ? Data("{\"id\":null,\"ok\":false,\"error\":\"bad_request\"}".utf8) : handler.answer(line: Data(line.utf8))
  FileHandle.standardOutput.write(answer + Data("\n".utf8))
}
