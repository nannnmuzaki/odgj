// ──────────────────────────────────────────────
// main.js — UI, image processing, canvas rendering
// ──────────────────────────────────────────────

// ─── Configuration ───
let GRID_SIZE = 40;
const CANVAS_SIZE = 600; // Internal render resolution

// ─── DOM Elements ───
const sourceInput = document.getElementById('sourceInput');
const targetInput = document.getElementById('targetInput');
const sourceCanvas = document.getElementById('sourceCanvas');
const targetCanvas = document.getElementById('targetCanvas');
const resultCanvas = document.getElementById('resultCanvas');
const startBtn = document.getElementById('startBtn');
const stopBtn = document.getElementById('stopBtn');
const downloadBtn = document.getElementById('downloadBtn');
const gridSizeSlider = document.getElementById('gridSize');
const gridSizeLabel = document.getElementById('gridSizeLabel');
const popSizeSlider = document.getElementById('popSize');
const popSizeLabel = document.getElementById('popSizeLabel');
const genCountEl = document.getElementById('genCount');
const fitCountEl = document.getElementById('fitCount');
const improvCountEl = document.getElementById('improvCount');
const swapsCountEl = document.getElementById('swapsCount');
const phaseBadge = document.getElementById('phaseBadge');
const phaseText = document.getElementById('phaseText');
const canvasWrapper = document.getElementById('canvasWrapper');
const progressFill = document.getElementById('progressFill');
const progressLabel = document.getElementById('progressLabel');

const sourceCtx = sourceCanvas.getContext('2d');
const targetCtx = targetCanvas.getContext('2d');
const resultCtx = resultCanvas.getContext('2d', { willReadFrequently: true });

// ─── State ───
let sourceImageEl = null; // loaded HTMLImageElement
let targetImageEl = null;
let sourceTempCanvas = null; // full-res temp canvas for source
let worker = null;
let isRunning = false;
let currentAssignment = null;

// ─── Slider handlers ───
gridSizeSlider.addEventListener('input', () => {
    GRID_SIZE = parseInt(gridSizeSlider.value);
    gridSizeLabel.textContent = `${GRID_SIZE}×${GRID_SIZE}`;
});

popSizeSlider.addEventListener('input', () => {
    popSizeLabel.textContent = popSizeSlider.value;
});

// ─── Image loading ───
function loadImage(file) {
    return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.src = URL.createObjectURL(file);
    });
}

function drawPreview(img, canvas, ctx) {
    const size = 250;
    canvas.width = size;
    canvas.height = size;
    ctx.drawImage(img, 0, 0, size, size);
    canvas.classList.remove('hidden');
}

sourceInput.addEventListener('change', async () => {
    if (!sourceInput.files[0]) return;
    sourceImageEl = await loadImage(sourceInput.files[0]);
    drawPreview(sourceImageEl, sourceCanvas, sourceCtx);
    document.getElementById('source-box').classList.add('has-image');
    checkReady();
});

targetInput.addEventListener('change', async () => {
    if (!targetInput.files[0]) return;
    targetImageEl = await loadImage(targetInput.files[0]);
    drawPreview(targetImageEl, targetCanvas, targetCtx);
    document.getElementById('target-box').classList.add('has-image');
    checkReady();
});

function checkReady() {
    const ready = sourceImageEl && targetImageEl;
    startBtn.disabled = !ready;
    if (ready) {
        progressLabel.textContent = 'Ready — click Start to begin evolution';
    }
}

// ─── Image Processing ───
function processImage(img) {
    const tileSize = Math.floor(CANVAS_SIZE / GRID_SIZE);
    const totalTiles = GRID_SIZE * GRID_SIZE;
    const renderSize = tileSize * GRID_SIZE;

    const tempCanvas = document.createElement('canvas');
    tempCanvas.width = renderSize;
    tempCanvas.height = renderSize;
    const tCtx = tempCanvas.getContext('2d', { willReadFrequently: true });
    tCtx.drawImage(img, 0, 0, renderSize, renderSize);

    // Get ALL pixel data at once (much faster than per-tile getImageData)
    const fullImageData = tCtx.getImageData(0, 0, renderSize, renderSize);
    const pixels = fullImageData.data;

    const tileAverages = new Float32Array(totalTiles * 3);

    for (let ty = 0; ty < GRID_SIZE; ty++) {
        for (let tx = 0; tx < GRID_SIZE; tx++) {
            const tileIdx = ty * GRID_SIZE + tx;
            let r = 0, g = 0, b = 0;
            const pixelCount = tileSize * tileSize;

            for (let py = 0; py < tileSize; py++) {
                const rowStart = ((ty * tileSize + py) * renderSize + tx * tileSize) * 4;
                for (let px = 0; px < tileSize; px++) {
                    const idx = rowStart + px * 4;
                    r += pixels[idx];
                    g += pixels[idx + 1];
                    b += pixels[idx + 2];
                }
            }

            tileAverages[tileIdx * 3] = r / pixelCount;
            tileAverages[tileIdx * 3 + 1] = g / pixelCount;
            tileAverages[tileIdx * 3 + 2] = b / pixelCount;
        }
    }

    return { tileAverages, tempCanvas, renderSize };
}

// ─── Drawing ───
function drawResult(assignment, sourceCanvas, renderSize) {
    const tileSize = Math.floor(CANVAS_SIZE / GRID_SIZE);
    const actualSize = tileSize * GRID_SIZE;

    resultCanvas.width = actualSize;
    resultCanvas.height = actualSize;

    for (let ty = 0; ty < GRID_SIZE; ty++) {
        for (let tx = 0; tx < GRID_SIZE; tx++) {
            const targetIdx = ty * GRID_SIZE + tx;
            const sourceIdx = assignment[targetIdx];

            const srcCol = sourceIdx % GRID_SIZE;
            const srcRow = Math.floor(sourceIdx / GRID_SIZE);

            resultCtx.drawImage(
                sourceCanvas,
                srcCol * tileSize, srcRow * tileSize, tileSize, tileSize,
                tx * tileSize, ty * tileSize, tileSize, tileSize
            );
        }
    }
}

// Draw the unshuffled source as initial result
function drawSourceAsResult(sourceCanvas, renderSize) {
    resultCanvas.width = renderSize;
    resultCanvas.height = renderSize;
    resultCtx.drawImage(sourceCanvas, 0, 0);
}

// ─── Phase badge ───
function setPhase(phase) {
    phaseBadge.className = 'phase-badge ' + phase;
    switch (phase) {
        case 'idle':
            phaseText.textContent = 'Idle';
            break;
        case 'init':
            phaseText.textContent = 'Initializing random population…';
            break;
        case 'evolving':
            phaseText.textContent = 'Evolving';
            break;
    }
}

// ─── Controls ───
startBtn.addEventListener('click', () => {
    if (!sourceImageEl || !targetImageEl) return;

    // Lock controls
    startBtn.disabled = true;
    stopBtn.disabled = false;
    downloadBtn.disabled = true;
    gridSizeSlider.disabled = true;
    popSizeSlider.disabled = true;
    isRunning = true;
    canvasWrapper.classList.add('running');

    GRID_SIZE = parseInt(gridSizeSlider.value);

    // Process images
    const sourceData = processImage(sourceImageEl);
    const targetData = processImage(targetImageEl);

    sourceTempCanvas = sourceData.tempCanvas;

    // Show source as initial result
    drawSourceAsResult(sourceTempCanvas, sourceData.renderSize);

    // Reset stats
    genCountEl.textContent = '0';
    fitCountEl.textContent = '—';
    document.getElementById('stagnationCount').textContent = '0';
    document.getElementById('popCount').textContent = popSizeSlider.value;
    progressFill.style.width = '0%';

    // Start worker
    if (worker) worker.terminate();
    worker = new Worker('worker.js');

    worker.postMessage({
        cmd: 'init',
        sourceRGBs: sourceData.tileAverages,
        targetRGBs: targetData.tileAverages,
        totalTiles: GRID_SIZE * GRID_SIZE,
        popSize: parseInt(popSizeSlider.value),
    });

    worker.onmessage = (e) => {
        const data = e.data;

        if (data.type === 'phase') {
            setPhase(data.phase);
        }

        if (data.type === 'update') {
            currentAssignment = data.assignment;
            drawResult(data.assignment, sourceTempCanvas, sourceData.renderSize);
            genCountEl.textContent = formatNumber(data.generation);
            fitCountEl.textContent = formatFitness(data.fitness);
            document.getElementById('stagnationCount').textContent = data.stagnation;

            // Progress bar shows stagnation toward auto-stop limit
            const prog = Math.min((data.stagnation / data.stagnationLimit) * 100, 100);
            progressFill.style.width = prog + '%';
            progressLabel.textContent = `Generation ${formatNumber(data.generation)} — evolving…`;
        }

        if (data.type === 'converged') {
            setPhase('idle');
            phaseText.textContent = 'Converged';
            progressLabel.textContent = `GA converged — no improvement for ${data.stagnation || ''} generations`;
            stopEvolution();
        }
    };
});

stopBtn.addEventListener('click', stopEvolution);

function stopEvolution() {
    if (worker) {
        worker.postMessage({ cmd: 'stop' });
        worker.terminate();
        worker = null;
    }
    isRunning = false;
    startBtn.disabled = false;
    stopBtn.disabled = true;
    downloadBtn.disabled = currentAssignment === null;
    gridSizeSlider.disabled = false;
    popSizeSlider.disabled = false;
    canvasWrapper.classList.remove('running');
    setPhase('idle');
    progressLabel.textContent = 'Evolution stopped';
}

// ─── Download ───
downloadBtn.addEventListener('click', () => {
    if (!currentAssignment) return;
    const link = document.createElement('a');
    link.download = `odgj-result-${GRID_SIZE}x${GRID_SIZE}.png`;
    link.href = resultCanvas.toDataURL('image/png');
    link.click();
});

// ─── Formatting helpers ───
function formatNumber(n) {
    if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + 'M';
    if (n >= 1_000) return (n / 1_000).toFixed(1) + 'K';
    return n.toString();
}

function formatFitness(f) {
    if (f >= 1_000_000) return (f / 1_000_000).toFixed(2) + 'M';
    if (f >= 1_000) return (f / 1_000).toFixed(1) + 'K';
    return Math.floor(f).toString();
}