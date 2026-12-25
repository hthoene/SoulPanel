// Lets a server fail at its disk, for scripts/safety.py:
//   cc -shared -fPIC -o fault.so fault.c -ldl; FAULT=<file> LD_PRELOAD=fault.so <server>
// The file says what happens to all files whose path holds <part>; while it is empty, nothing does:
//   kill <point> <part>   the process is killed at this point. Each access to the disk has two: for
//                         2n-1 it has not happened, or only half of what is written; for 2n it has.
//   full <bytes> <part>   so many bytes fit, then the disk is full.
#define _GNU_SOURCE
#include <dlfcn.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <pthread.h>
#include <signal.h>
#include <stdarg.h>
#include <stdio.h>
#include <string.h>
#include <sys/syscall.h>
#include <sys/types.h>
#include <unistd.h>
#include <stdlib.h>

#define REAL(name) ((__typeof__(&name))dlsym(RTLD_NEXT, #name))

static pthread_mutex_t turn = PTHREAD_MUTEX_INITIALIZER;
static char now[PATH_MAX];
static long passed;

// Whether something is wanted for this path; `kind` is k or f, `number` what stands behind it.
static int wanted(const char *path, char *kind, long *number) {
    const char *file = getenv("FAULT");
    if (!file || !path) return 0;
    char text[PATH_MAX] = {0}, word[8] = {0}, part[PATH_MAX] = {0};
    int from = syscall(SYS_openat, AT_FDCWD, file, O_RDONLY | O_CLOEXEC);
    if (from < 0) return 0;
    long length = syscall(SYS_read, from, text, sizeof text - 1);
    syscall(SYS_close, from);
    if (length <= 0 || sscanf(text, "%7s %ld %4095s", word, number, part) != 3) return 0;
    if (!strstr(path, part)) return 0;
    if (strcmp(now, text)) {
        strcpy(now, text);
        passed = 0;
    }
    *kind = word[0];
    return 1;
}

static const char *path_of(int file, char *path) {
    char name[64];
    snprintf(name, sizeof name, "/proc/self/fd/%d", file);
    long length = readlink(name, path, PATH_MAX - 1);
    if (length < 0) return NULL;
    path[length] = 0;
    return path;
}

static void die(const char *what, const char *path, int is_after) {
    char line[PATH_MAX + 64];
    int length = snprintf(line, sizeof line, "\nfault: killed %s %s %s\n", is_after ? "after" : "before", what, path);
    syscall(SYS_write, 2, line, length);
    syscall(SYS_kill, getpid(), SIGKILL);
    for (;;) pause();
}

// The point after this access, or 0 if it does not count. Dies before it if that is wanted.
static long begins(const char *what, const char *path, int file, const void *bytes, size_t length) {
    char kind = 0;
    long number = 0, own = 0;
    pthread_mutex_lock(&turn);
    if (wanted(path, &kind, &number) && kind == 'k') {
        passed += 2;
        if (number == passed - 1) {
            if (bytes) syscall(SYS_write, file, bytes, length / 2);
            die(what, path, 0);
        }
        own = number == passed ? 1 : 0;
    }
    pthread_mutex_unlock(&turn);
    return own;
}

ssize_t write(int file, const void *bytes, size_t length) {
    char space[PATH_MAX], kind = 0;
    if (!getenv("FAULT")) return syscall(SYS_write, file, bytes, length);
    const char *path = path_of(file, space);
    long number = 0;
    pthread_mutex_lock(&turn);
    int is_wanted = wanted(path, &kind, &number);
    if (is_wanted && kind == 'f') {
        long left = number - passed;
        if (left <= 0 && length) {
            pthread_mutex_unlock(&turn);
            errno = ENOSPC;
            return -1;
        }
        if ((long)length > left) length = left;
        passed += length;
    }
    pthread_mutex_unlock(&turn);
    long own = begins("write", path, file, bytes, length);
    ssize_t done = syscall(SYS_write, file, bytes, length);
    if (own) die("write", path, 1);
    return done;
}

#define ON_FILE(name)                                        \
    int name(int file) {                                     \
        char space[PATH_MAX];                                \
        const char *path = path_of(file, space);             \
        long own = begins(#name, path, file, NULL, 0);       \
        int done = REAL(name)(file);                         \
        int why = errno;                                     \
        if (own) die(#name, path, 1);                        \
        errno = why;                                         \
        return done;                                         \
    }
ON_FILE(fsync)
ON_FILE(fdatasync)

int rename(const char *from, const char *to) {
    long own = begins("rename", to, -1, NULL, 0);
    int done = REAL(rename)(from, to);
    int why = errno;
    if (own) die("rename", to, 1);
    errno = why;
    return done;
}

int unlink(const char *path) {
    long own = begins("unlink", path, -1, NULL, 0);
    int done = REAL(unlink)(path);
    int why = errno;
    if (own) die("unlink", path, 1);
    errno = why;
    return done;
}
