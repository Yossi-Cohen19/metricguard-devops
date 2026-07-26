#!/usr/bin/env bash
# a/b canary compile preflight — D-38 amendment (1b), binding before any counted dispatch.
#
# WHY THIS EXISTS
# The counted twice-build compares replica *a* against replica *b* on DIFFERENT
# hosts. `TARGET_BUILD_ENVIRONMENTS` is empty for both Linux targets, so the
# ceremony carries no compiler-determinism control of its own: a compiler
# divergence between the two hosts would first surface at the reconcile job,
# i.e. after the full ~3.5 h counted compile of 146 modules x 3 CPython
# versions. Pinned NVRs make divergence unlikely, but NVR equality is a proxy,
# not a proof (same NVR, different host state, still-different output is
# possible). This script produces the proof: an actual native compile whose
# output bytes are compared across replicas.
#
# USAGE
#   scripts/factory/canary_compile_preflight.sh            # uses the locked epoch
#   SOURCE_DATE_EPOCH=... scripts/factory/canary_compile_preflight.sh
#
# Run it on replica a and replica b of the SAME arch and require the printed
# CANARY_SO_SHA256 values to be identical. Cross-arch values differ by design.
#
# The build happens in a fixed absolute path (/tmp/mg-canary) on every host, so
# any path-dependent bytes (debug info, __FILE__) are held constant and cannot
# mask or fake a difference. Scratch only — nothing under
# /opt/metricguard/phase3 is read for writing or modified.
set -euo pipefail

EPOCH="${SOURCE_DATE_EPOCH:-1784764787}"
WORK=/tmp/mg-canary
PY="${MG_CANARY_PYTHON:-/opt/metricguard/phase3/toolchains/python-3.12/bin/python3.12}"

if ! command -v gcc >/dev/null 2>&1; then
  echo "CANARY_RESULT: FAIL — gcc absent (this is the fourteenth seam; see D-38)" >&2
  exit 2
fi
if [ ! -x "$PY" ]; then
  echo "CANARY_RESULT: FAIL — staged python not executable at $PY" >&2
  exit 2
fi

rm -rf "$WORK"
mkdir -p "$WORK"
cd "$WORK"

cat > canary.c <<'CEOF'
#define PY_SSIZE_T_CLEAN
#include <Python.h>
static PyObject *mg_canary_add(PyObject *self, PyObject *args) {
    long a = 0, b = 0;
    if (!PyArg_ParseTuple(args, "ll", &a, &b)) return NULL;
    return PyLong_FromLong(a + b);
}
static PyMethodDef MgCanaryMethods[] = {
    {"add", mg_canary_add, METH_VARARGS, "add two longs"},
    {NULL, NULL, 0, NULL}
};
static struct PyModuleDef mgcanarymodule = {
    PyModuleDef_HEAD_INIT, "mg_canary", NULL, -1, MgCanaryMethods
};
PyMODINIT_FUNC PyInit_mg_canary(void) { return PyModule_Create(&mgcanarymodule); }
CEOF

INC="$("$PY" -c "import sysconfig;print(sysconfig.get_paths()['include'])")"
export SOURCE_DATE_EPOCH="$EPOCH"

gcc -O2 -fPIC -shared -DPy_LIMITED_API=0x030c0000 -I"$INC" -o canary.so canary.c

echo "CANARY_HOST: $(hostname)"
echo "CANARY_TARGET: $(gcc -dumpmachine)"
echo "CANARY_GCC_NVR: $(rpm -q --qf '%{NAME}-%{VERSION}-%{RELEASE}.%{ARCH}' gcc)"
echo "CANARY_GLIBC_DEVEL_NVR: $(rpm -q --qf '%{NAME}-%{VERSION}-%{RELEASE}.%{ARCH}' glibc-devel)"
echo "CANARY_SOURCE_DATE_EPOCH: $EPOCH"
echo "CANARY_C_SHA256: $(sha256sum canary.c | cut -d' ' -f1)"
echo "CANARY_SO_SHA256: $(sha256sum canary.so | cut -d' ' -f1)"

cd /
rm -rf "$WORK"
echo "CANARY_RESULT: OK (compare CANARY_SO_SHA256 across replica a and b of this arch)"
