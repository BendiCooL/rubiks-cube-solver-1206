[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/BendiCooL/rubiks-cube-solver-1206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/BendiCooL/rubiks-cube-solver-1206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

# Rubik's Cube Solver

A from-scratch Kociemba two-phase solver for the [make.fun Rubik's Cube Solver bounty](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206).

`main.ts` (Node 22, stdlib only, no network) reads ten 3×3×3 cubes from
`MAKEFUN_INPUT_DIR/<id>/cube.txt` (54-letter facelet strings, Kociemba order)
and writes a space-separated move list to `MAKEFUN_OUTPUT_DIR/<id>/solution.txt`
for each one. Phase 1 (IDA* with twist/flip/slice pruning tables) reaches the G1
subgroup; phase 2 (IDA* with slice-perm/corner-perm and slice-perm/edge-perm
pruning tables) solves inside G1. The search is fully deterministic: fixed move
order, no clock, no randomness, node-count budgets only.

Practice set (kit, drand round 34540713): **score 618,716** (10/10 solved,
19–23 moves, ~9.6 s of the 60 s wall budget), vs the house two-phase baseline
of 564,967. Both executions are byte-identical (verified by the kit's
grade-local L1 regrade).

## Run

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```
