// Prototype: today's Qt app on iPad and iPhone (issue 33). Not for merging.
#pragma once

#include "rust/cxx.h"

// Files the user picked lie outside the app's own folder. QFile starts and
// stops the security-scoped access Qt keeps for them; std::fs does not.
rust::String ios_read(rust::Str path);
void ios_write(rust::Str path, rust::Str text);
// 0 written, 1 changed by another program, 2 missing. Nothing is written
// unless it is 0.
int32_t ios_save_over(rust::Str path, rust::Str saved, rust::Str text);
rust::String ios_resource(rust::Str name);
