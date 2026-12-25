#pragma once

#include <stdio.h>
#include <stdlib.h>

extern int g_checks;

#define CHECK(condition)                                                     \
  do {                                                                       \
    g_checks++;                                                              \
    if (!(condition)) {                                                      \
      fprintf(stderr, "%s:%d: failed: %s\n", __FILE__, __LINE__, #condition); \
      exit(1);                                                               \
    }                                                                        \
  } while (0)
