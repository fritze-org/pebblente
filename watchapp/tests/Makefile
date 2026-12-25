# Tests that need no watch and no Pebble SDK. `make` runs all of them; see "Development" in the README.md of the repository.

CFLAGS = -std=c11 -g -O1 -Wall -Wextra -Werror \
         -fsanitize=address,undefined -fno-sanitize-recover=all -Ihost -I../src/c
WATCH = ../src/c/totp.c ../src/c/codes.c ../src/c/transfer.c ../src/c/store.c host/fake_persist.c
HEADERS = $(wildcard ../src/c/*.h host/*.h host/*.inc)

.PHONY: all c js clean

all: c js

c: out/test_watch
	./out/test_watch

js: out/watch_sim
	node --test *.test.js

out/%: host/%.c $(WATCH) $(HEADERS)
	@mkdir -p out
	$(CC) $(CFLAGS) -o $@ $< $(WATCH)

clean:
	rm -rf out
