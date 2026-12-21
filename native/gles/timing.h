#pragma once
// One worker owns one GLES context on one thread. No extra GPU waits.
void timing_conversion(void);
void timing_converted(void);
void timing_wait(void);
void timing_collect(void);
void timing_submit(void);
void timing_submitted(void);
void timing_drain(void);
void timing_drained(void);
