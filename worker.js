// ═══════════════════════════════════════════════════════════
// GENETIC ALGORITHM — Image Tile Assignment Problem
// ═══════════════════════════════════════════════════════════
//
// Problem:
//   Given N source tiles and N target positions, find the
//   permutation that minimizes total color distance.
//
// GA Components:
//   Chromosome:  Permutation array (assignment[targetPos] = sourceIdx)
//   Fitness:     Sum of squared RGB distances (lower = better)
//   Init:        Random permutations (Fisher-Yates shuffle)
//   Selection:   Tournament selection (k=3)
//   Crossover:   PMX (Partially Mapped Crossover)
//   Mutation:    Swap mutation (swap 2 random positions)
//   Replacement: Generational with elitism (top 2 survive)
//
// ═══════════════════════════════════════════════════════════

// ─── GA Parameters ───
const CROSSOVER_RATE = 0.85;
const MUTATION_RATE = 0.9;
const TOURNAMENT_K = 3;
const ELITE_COUNT = 2;
const GENS_PER_BATCH = 10;
const STAGNATION_LIMIT = 100; // Auto-stop after this many gens without improvement

// ─── State ───
let sourceRGBs, targetRGBs, totalTiles, popSize;
let population = [];
let generation = 0;
let isRunning = false;
let bestEverFitness = Infinity;
let stagnationCounter = 0; // Gens since last improvement

// ─── Message Handler ───
self.onmessage = function (e) {
    if (e.data.cmd === 'init') {
        sourceRGBs = e.data.sourceRGBs;
        targetRGBs = e.data.targetRGBs;
        totalTiles = e.data.totalTiles;
        popSize = e.data.popSize || 10;
        generation = 0;
        bestEverFitness = Infinity;
        stagnationCounter = 0;
        isRunning = true;

        // Initialize population
        self.postMessage({ type: 'phase', phase: 'init' });
        initPopulation();

        // Send generation 0 (the starting point)
        let best = population[0];
        for (let i = 1; i < popSize; i++) {
            if (population[i].fitness < best.fitness) best = population[i];
        }
        bestEverFitness = best.fitness;

        self.postMessage({
            type: 'update',
            generation: 0,
            assignment: best.genes,
            fitness: best.fitness,
            stagnation: 0,
        });

        // Start GA evolution loop
        self.postMessage({ type: 'phase', phase: 'evolving' });
        setTimeout(evolveBatch, 0);

    } else if (e.data.cmd === 'stop') {
        isRunning = false;
    }
};

// ═══════════════════════════════════════════════════════════
// 1. INITIALIZATION — Identity + Perturbation
//    Start from the original source image layout (identity
//    permutation), then add increasing random swaps to create
//    diversity. The GA will evolve this toward the target.
// ═══════════════════════════════════════════════════════════

function initPopulation() {
    population = [];

    // Base = identity permutation (source image as-is)
    const base = new Int32Array(totalTiles);
    for (let i = 0; i < totalTiles; i++) base[i] = i;

    for (let p = 0; p < popSize; p++) {
        const genes = new Int32Array(base);

        // Add increasing perturbation for diversity
        // Individual 0 = pure identity (source image)
        // Later individuals = more shuffled
        const numSwaps = Math.floor(totalTiles * 0.1 * p);
        for (let s = 0; s < numSwaps; s++) {
            const a = randInt(totalTiles), b = randInt(totalTiles);
            const tmp = genes[a]; genes[a] = genes[b]; genes[b] = tmp;
        }

        population.push({ genes, fitness: fitness(genes) });
    }
}

// ═══════════════════════════════════════════════════════════
// 2. FITNESS FUNCTION
//    Sum of squared Euclidean distances in RGB space.
//    Lower fitness = better color match.
//
//    For each target position i:
//      fitness += (srcR - tgtR)² + (srcG - tgtG)² + (srcB - tgtB)²
// ═══════════════════════════════════════════════════════════

function fitness(genes) {
    let total = 0;
    for (let i = 0; i < totalTiles; i++) {
        const s = genes[i];
        const dr = sourceRGBs[s * 3]     - targetRGBs[i * 3];
        const dg = sourceRGBs[s * 3 + 1] - targetRGBs[i * 3 + 1];
        const db = sourceRGBs[s * 3 + 2] - targetRGBs[i * 3 + 2];
        total += dr * dr + dg * dg + db * db;
    }
    return total;
}

// ═══════════════════════════════════════════════════════════
// 3. SELECTION — Tournament Selection (k=3)
//    Pick k random individuals, return the best one.
//    Balances selection pressure vs diversity.
// ═══════════════════════════════════════════════════════════

function tournamentSelect() {
    let best = population[randInt(popSize)];
    for (let i = 1; i < TOURNAMENT_K; i++) {
        const contender = population[randInt(popSize)];
        if (contender.fitness < best.fitness) best = contender;
    }
    return best;
}

// ═══════════════════════════════════════════════════════════
// 4. CROSSOVER — Partially Mapped Crossover (PMX)
//    Standard crossover operator for permutation chromosomes.
//
//    Steps:
//    1. Pick a random segment [start..end]
//    2. Copy that segment from parent1 into child
//    3. For values in parent2's segment not yet placed,
//       follow the mapping chain to find a valid position
//    4. Fill remaining positions from parent2
// ═══════════════════════════════════════════════════════════

function pmxCrossover(p1, p2) {
    const n = p1.length;
    const child = new Int32Array(n).fill(-1);

    // Inverse lookup: p2Inv[value] = position of value in p2
    const p2Inv = new Int32Array(n);
    for (let i = 0; i < n; i++) p2Inv[p2[i]] = i;

    // Random segment
    let start = randInt(n), end = randInt(n);
    if (start > end) { const t = start; start = end; end = t; }

    // Step 1: Copy segment from parent1
    const placed = new Uint8Array(n);
    for (let i = start; i <= end; i++) {
        child[i] = p1[i];
        placed[p1[i]] = 1;
    }

    // Step 2: Map parent2's segment values to open positions
    for (let i = start; i <= end; i++) {
        if (placed[p2[i]]) continue;
        let pos = i;
        while (pos >= start && pos <= end) {
            pos = p2Inv[p1[pos]];
        }
        child[pos] = p2[i];
        placed[p2[i]] = 1;
    }

    // Step 3: Fill remaining from parent2
    for (let i = 0; i < n; i++) {
        if (child[i] === -1) child[i] = p2[i];
    }

    return child;
}

// ═══════════════════════════════════════════════════════════
// 5. MUTATION — Swap Mutation
//    Swap two randomly chosen positions in the chromosome.
//    For permutations, swap preserves validity (no duplicates).
// ═══════════════════════════════════════════════════════════

function swapMutate(genes) {
    const a = randInt(totalTiles), b = randInt(totalTiles);
    const tmp = genes[a]; genes[a] = genes[b]; genes[b] = tmp;
}

// ═══════════════════════════════════════════════════════════
// 6. GA MAIN LOOP — Generational Replacement with Elitism
//
//    Each generation:
//    1. Sort population by fitness
//    2. Copy elite individuals to next generation
//    3. Fill remaining with offspring (selection → crossover → mutation)
//    4. Replace old population
// ═══════════════════════════════════════════════════════════

function evolveGeneration() {
    // Sort population by fitness (best first)
    population.sort((a, b) => a.fitness - b.fitness);

    const newPop = [];

    // Elitism: top individuals survive unchanged
    for (let i = 0; i < ELITE_COUNT && i < popSize; i++) {
        newPop.push({
            genes: new Int32Array(population[i].genes),
            fitness: population[i].fitness,
        });
    }

    // Fill remaining slots with offspring
    while (newPop.length < popSize) {
        // Selection
        const parent1 = tournamentSelect();
        const parent2 = tournamentSelect();

        // Crossover
        let childGenes;
        if (Math.random() < CROSSOVER_RATE) {
            childGenes = pmxCrossover(parent1.genes, parent2.genes);
        } else {
            childGenes = new Int32Array(parent1.genes);
        }

        // Mutation (1–3 swaps)
        if (Math.random() < MUTATION_RATE) {
            const numSwaps = 1 + randInt(3);
            for (let s = 0; s < numSwaps; s++) swapMutate(childGenes);
        }

        newPop.push({ genes: childGenes, fitness: fitness(childGenes) });
    }

    population = newPop;
    generation++;
}

// ═══════════════════════════════════════════════════════════
// 7. BATCH RUNNER — Run N generations, then report to UI
// ═══════════════════════════════════════════════════════════

function evolveBatch() {
    if (!isRunning) return;

    for (let g = 0; g < GENS_PER_BATCH; g++) {
        evolveGeneration();
    }

    // Find best individual
    let best = population[0];
    for (let i = 1; i < popSize; i++) {
        if (population[i].fitness < best.fitness) best = population[i];
    }

    // Track stagnation (convergence detection)
    if (best.fitness < bestEverFitness) {
        bestEverFitness = best.fitness;
        stagnationCounter = 0;
    } else {
        stagnationCounter += GENS_PER_BATCH;
    }

    self.postMessage({
        type: 'update',
        generation,
        assignment: best.genes,
        fitness: best.fitness,
        stagnation: stagnationCounter,
        stagnationLimit: STAGNATION_LIMIT,
    });

    // Auto-stop if fitness hasn't improved for STAGNATION_LIMIT generations
    if (stagnationCounter >= STAGNATION_LIMIT) {
        isRunning = false;
        self.postMessage({ type: 'converged' });
        return;
    }

    setTimeout(evolveBatch, 0);
}

// ─── Helpers ───

function randInt(max) {
    return Math.floor(Math.random() * max);
}