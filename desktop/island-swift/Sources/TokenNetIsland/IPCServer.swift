import Foundation

/// Listens on a Unix-domain socket at /tmp/tokennet-island.sock using POSIX.
/// Accepts newline-delimited JSON: {"cmd":"expand"}, {"cmd":"collapse"}, or data updates.
class IPCServer {
    static let socketPath = "/tmp/tokennet-island.sock"

    private var serverFD: Int32 = -1
    /// Handler receives the full JSON payload dict so callers can read extra
    /// fields beyond "cmd" (e.g. "lang" for set_lang).
    private let commandHandler: ([String: Any]) -> Void
    private let queue = DispatchQueue(label: "tokennet.island.ipc", qos: .utility)

    init(commandHandler: @escaping ([String: Any]) -> Void) {
        self.commandHandler = commandHandler
    }

    func start() {
        queue.async { [weak self] in self?.run() }
    }

    private func run() {
        // Clean up stale socket
        unlink(IPCServer.socketPath)

        serverFD = socket(AF_UNIX, SOCK_STREAM, 0)
        guard serverFD >= 0 else {
            print("[IPCServer] socket() failed")
            return
        }

        var addr = sockaddr_un()
        addr.sun_family = sa_family_t(AF_UNIX)
        withUnsafeMutablePointer(to: &addr.sun_path) { ptr in
            IPCServer.socketPath.withCString { cstr in
                ptr.withMemoryRebound(to: CChar.self, capacity: 108) { dst in
                    _ = strlcpy(dst, cstr, 108)
                }
            }
        }

        let bindResult = withUnsafePointer(to: &addr) { ptr -> Int32 in
            ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockPtr in
                bind(serverFD, sockPtr, socklen_t(MemoryLayout<sockaddr_un>.size))
            }
        }
        guard bindResult == 0 else {
            print("[IPCServer] bind() failed: \(errno)")
            return
        }

        listen(serverFD, 5)
        print("[IPCServer] Listening on \(IPCServer.socketPath)")

        while true {
            let clientFD = accept(serverFD, nil, nil)
            guard clientFD >= 0 else { break }
            // The serial accept loop never returns. Process clients on a separate queue.
            DispatchQueue.global(qos: .utility).async { [self] in handleClient(clientFD) }
        }
    }

    private func handleClient(_ fd: Int32) {
        defer { close(fd) }
        var buffer = [UInt8](repeating: 0, count: 16 * 1024)
        var pending = Data()
        while true {
            let n = read(fd, &buffer, buffer.count)
            guard n > 0 else { break }
            pending.append(contentsOf: buffer.prefix(n))
            while let newline = pending.firstIndex(of: 10) {
                let message = pending.prefix(upTo: newline)
                if let json = try? JSONSerialization.jsonObject(with: message) as? [String: Any],
                   json["cmd"] is String {
                    commandHandler(json)
                }
                pending.removeSubrange(...newline)
            }
            if pending.count > 2_000_000 { return }
        }
    }
}
