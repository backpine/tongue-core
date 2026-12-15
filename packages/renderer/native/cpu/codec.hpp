#pragma once
#include <algorithm>
#include <array>
#include <cstdio>
#include <cstdint>
#include <memory>
#include <span>
#include <stdexcept>
#include <vector>
#include <utility>

using Byte = uint8_t;
using Bytes = std::span<const Byte>;
inline void require(bool ok, const char *message) {
    if (!ok) throw std::runtime_error(message);
}

// All calls are synchronous on the worker thread. No exception crosses the ABI.
inline thread_local char last_error[512];
template<class F, class T>
auto guarded(F work, T failure) noexcept -> decltype(work()) {
    try { return work(); }
    catch (const std::exception &e) { std::snprintf(last_error, sizeof last_error, "%s", e.what()); }
    catch (...) { std::snprintf(last_error, sizeof last_error, "unknown codec failure"); }
    return failure;
}
