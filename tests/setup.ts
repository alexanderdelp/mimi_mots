// B-121: Unit-Tests sehen Mimi und Mots ohne Weihnachtsmütze, auch wenn sie im Dezember laufen.
// Tests der Mütze selbst heben das auf (tests/avatar.test.ts).
(globalThis as { __xmas?: boolean }).__xmas = false;
