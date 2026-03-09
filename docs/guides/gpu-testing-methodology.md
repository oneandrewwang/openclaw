---
summary: "Testing methodology for multi-GPU setups (RTX 5080 + 5090) with OpenClaw"
read_when:
  - You have a multi-GPU PC and want to test local models with OpenClaw
  - You want benchmarks and practical workflows for NVIDIA GPUs
title: "GPU Testing Methodology"
---

# GPU Testing Methodology: RTX 5080 + RTX 5090 with OpenClaw

This guide provides a structured testing methodology for a setup where a Mac Mini runs OpenClaw and SSHes into a PC with an NVIDIA RTX 5080 (16 GB VRAM) and RTX 5090 (32 GB VRAM) — 48 GB total VRAM.

## Architecture Overview

```
┌─────────────┐       SSH / HTTP        ┌──────────────────────────────┐
│  Mac Mini   │ ◄────────────────────►  │  GPU PC                      │
│  OpenClaw   │                         │  RTX 5090 (32 GB)            │
│  Gateway    │                         │  RTX 5080 (16 GB)            │
│             │                         │  Ollama / vLLM / LM Studio   │
└─────────────┘                         └──────────────────────────────┘
```

OpenClaw on the Mac Mini connects to inference servers running on the GPU PC via HTTP (forwarded over SSH or exposed on the local network).

---

## Phase 1: Environment Validation

Before benchmarking, confirm the hardware and drivers are working.

### 1.1 GPU Detection

Run on the GPU PC:

```bash
# Verify both GPUs are detected
nvidia-smi

# Check CUDA version
nvcc --version

# Detailed GPU info
nvidia-smi -q | grep -E "Product Name|Memory|CUDA"
```

**Expected:** Both GPUs listed with correct VRAM (16 GB / 32 GB), CUDA 12.x+.

### 1.2 Multi-GPU Communication

```bash
# Check peer-to-peer access between GPUs
nvidia-smi topo -m
```

### 1.3 Network Throughput (Mac Mini to GPU PC)

```bash
# On GPU PC: start iperf server
iperf3 -s

# On Mac Mini: test throughput
iperf3 -c <gpu-pc-ip>
```

**Target:** 1 Gbps+ for smooth streaming; 10 Gbps ideal for large batch inference.

---

## Phase 2: Single-GPU Inference Servers

Test each GPU independently before combining them.

### 2.1 Ollama (Simplest Setup)

Install and run on the GPU PC:

```bash
# Install Ollama
curl -fsSL https://ollama.ai/install.sh | sh

# Your models are already loaded — just start serving
# (binds to 0.0.0.0 for remote access)
OLLAMA_HOST=0.0.0.0:11434 ollama serve
```

Configure OpenClaw on the Mac Mini:

```json5
{
  agents: {
    defaults: {
      model: {
        // Use whichever model you want as primary; add fallbacks as needed
        primary: "ollama/<your-primary-model>",
        fallbacks: ["ollama/<your-fallback-model>"],
      },
    },
  },
  models: {
    providers: {
      ollama: {
        baseUrl: "http://<gpu-pc-ip>:11434",
        apiKey: "ollama-local",
        api: "ollama",
      },
    },
  },
}
```

Ollama auto-discovers tool-capable models, so any model you've already loaded will show up.

### 2.2 vLLM (Higher Throughput, Multi-GPU Tensor Parallelism)

vLLM supports splitting a single large model across both GPUs using tensor parallelism.

```bash
# Install vLLM
pip install vllm

# Single GPU (5090): serve any model that fits in 32 GB
vllm serve <your-model> \
  --dtype auto \
  --max-model-len 32768 \
  --gpu-memory-utilization 0.90 \
  --port 8000

# Multi-GPU tensor parallelism (both GPUs): split a larger model across both
vllm serve <your-large-model> \
  --dtype auto \
  --tensor-parallel-size 2 \
  --max-model-len 65536 \
  --gpu-memory-utilization 0.90 \
  --port 8000
```

Configure OpenClaw:

```json5
{
  agents: {
    defaults: {
      model: { primary: "vllm/<your-model-id>" },
    },
  },
  models: {
    providers: {
      vllm: {
        baseUrl: "http://<gpu-pc-ip>:8000/v1",
        apiKey: "vllm-local",
        api: "openai-completions",
        // vLLM auto-discovers models from GET /v1/models,
        // but you can also list them explicitly:
        models: [
          {
            id: "<your-model-id>",
            name: "<display name>",
            reasoning: false,  // set true for reasoning models
            input: ["text"],
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
            contextWindow: 65536,
            maxTokens: 8192,
          },
        ],
      },
    },
  },
}
```

### 2.3 LM Studio (GUI-Friendly)

Download from [lmstudio.ai](https://lmstudio.ai). Load any of your models, enable the local server, and configure OpenClaw as shown in [Local Models](/gateway/local-models).

---

## Phase 3: Benchmarks

### 3.1 Tokens-Per-Second (TPS) Benchmark

Create this script on the GPU PC to measure raw inference speed:

```bash
#!/bin/bash
# benchmark-tps.sh — Measure tokens/sec for a local inference server
# Usage: ./benchmark-tps.sh <base-url> <model-id>

BASE_URL="${1:-http://127.0.0.1:11434}"
MODEL="${2:-<your-model>}"
PROMPT="Write a detailed explanation of how neural networks learn through backpropagation, including the chain rule, gradient descent, and common optimization techniques. Be thorough and technical."

echo "=== TPS Benchmark ==="
echo "Server: $BASE_URL"
echo "Model:  $MODEL"
echo ""

# For Ollama native API
START=$(date +%s%N)
RESPONSE=$(curl -s "$BASE_URL/api/generate" \
  -d "{\"model\": \"$MODEL\", \"prompt\": \"$PROMPT\", \"stream\": false}")
END=$(date +%s%N)

EVAL_COUNT=$(echo "$RESPONSE" | jq '.eval_count // 0')
EVAL_DURATION_NS=$(echo "$RESPONSE" | jq '.eval_duration // 0')

if [ "$EVAL_DURATION_NS" -gt 0 ]; then
  TPS=$(echo "scale=2; $EVAL_COUNT / ($EVAL_DURATION_NS / 1000000000)" | bc)
  TOTAL_MS=$(echo "scale=0; ($END - $START) / 1000000" | bc)
  echo "Tokens generated: $EVAL_COUNT"
  echo "Generation TPS:   $TPS tok/s"
  echo "Total wall time:  ${TOTAL_MS}ms"
else
  echo "No eval metrics returned. Check model and server."
fi
```

### 3.2 Context Window Stress Test

Test how large a context each configuration can handle:

```bash
#!/bin/bash
# benchmark-context.sh — Find max usable context for a model
# Usage: ./benchmark-context.sh <base-url> <model-id>

BASE_URL="${1:-http://127.0.0.1:11434}"
MODEL="${2:-<your-model>}"

for CTX in 4096 8192 16384 32768 65536 131072; do
  echo -n "Testing context=$CTX... "
  # Generate a prompt of approximately CTX/4 tokens (rough estimate)
  PROMPT=$(python3 -c "print('Hello world. ' * ($CTX // 8))")

  RESPONSE=$(curl -s -w "\n%{http_code}" --max-time 120 \
    "$BASE_URL/api/generate" \
    -d "{\"model\": \"$MODEL\", \"prompt\": \"$PROMPT\", \"stream\": false, \"options\": {\"num_ctx\": $CTX}}")

  HTTP_CODE=$(echo "$RESPONSE" | tail -1)
  if [ "$HTTP_CODE" = "200" ]; then
    echo "OK"
  else
    echo "FAILED (HTTP $HTTP_CODE) — max usable context is likely the previous value"
    break
  fi
done
```

### 3.3 Multi-Model Concurrent Load Test

Test running different models on each GPU simultaneously:

```bash
# Terminal 1: Larger model on GPU 0 (5090, 32 GB)
CUDA_VISIBLE_DEVICES=0 vllm serve <your-large-model> \
  --port 8000 --gpu-memory-utilization 0.85

# Terminal 2: Smaller/faster model on GPU 1 (5080, 16 GB)
CUDA_VISIBLE_DEVICES=1 vllm serve <your-smaller-model> \
  --port 8001 --gpu-memory-utilization 0.85
```

Configure OpenClaw with both as separate providers:

```json5
{
  models: {
    mode: "merge",
    providers: {
      "vllm-gpu0": {
        baseUrl: "http://<gpu-pc-ip>:8000/v1",
        apiKey: "vllm-local",
        api: "openai-completions",
        models: [
          {
            id: "<your-gpu0-model-id>",
            name: "<display name> (5090)",
            reasoning: true,  // adjust per model
            input: ["text"],
            contextWindow: 32768,
            maxTokens: 8192,
          },
        ],
      },
      "vllm-gpu1": {
        baseUrl: "http://<gpu-pc-ip>:8001/v1",
        apiKey: "vllm-local",
        api: "openai-completions",
        models: [
          {
            id: "<your-gpu1-model-id>",
            name: "<display name> (5080)",
            reasoning: false,  // adjust per model
            input: ["text"],
            contextWindow: 32768,
            maxTokens: 8192,
          },
        ],
      },
    },
  },
  agents: {
    defaults: {
      model: {
        primary: "vllm-gpu0/<your-gpu0-model-id>",
        fallbacks: ["vllm-gpu1/<your-gpu1-model-id>"],
      },
    },
  },
}
```

### 3.4 Benchmark Comparison Table

Run each configuration and record results in this format:

| Config | Model | GPU(s) | VRAM Used | TPS (gen) | Max Context | Time to First Token |
|--------|-------|--------|-----------|-----------|-------------|---------------------|
| Ollama single | (your large model) | 5090 | ? | ? | ? | ? |
| Ollama single | (your medium model) | 5080 | ? | ? | ? | ? |
| vLLM TP=1 | (single-GPU model) | 5090 | ? | ? | ? | ? |
| vLLM TP=2 | (split across both) | 5090+5080 | ? | ? | ? | ? |
| vLLM dual | (two separate models) | 5090+5080 | ? | ? | ? | ? |
| LM Studio | (any loaded model) | 5090 | ? | ? | ? | ? |

Fill in with whichever models you're running. The table is meant to compare *configurations*, not specific models.

---

## Phase 4: Practical OpenClaw Workflows

### 4.1 Hybrid Local + Cloud (Recommended Daily Driver)

Use local models for routine tasks, cloud models for complex reasoning:

```json5
{
  agents: {
    defaults: {
      model: {
        primary: "<cloud-provider>/<cloud-model>",
        fallbacks: [
          "vllm-gpu0/<your-gpu0-model-id>",
          "vllm-gpu1/<your-gpu1-model-id>",
        ],
      },
    },
  },
}
```

**Use case:** Cloud primary with free local fallback when rate-limited or offline.

### 4.2 Privacy-First Local-Only

For sensitive conversations where data must not leave your network:

```json5
{
  agents: {
    defaults: {
      model: {
        // Point at whichever local models you prefer
        primary: "ollama/<your-primary-model>",
        fallbacks: ["ollama/<your-fallback-model>"],
      },
    },
  },
}
```

### 4.3 Cost Optimization (Zero API Spend)

Run everything locally. Use the 5090 for the primary (larger model) and 5080 for fallback (smaller/faster model):

- **5090 (32 GB):** Your biggest model that fits — handles complex reasoning
- **5080 (16 GB):** A smaller/faster model — quick responses for simple tasks

### 4.4 Multi-Agent Parallel Inference

OpenClaw supports multiple agents. With two GPUs, you can run two inference servers and assign different agents to different models:

- **Agent 1 (reasoning):** Uses a reasoning-capable model on the 5090 for planning and analysis
- **Agent 2 (coding):** Uses a code-focused model on the 5080 for code generation

### 4.5 TTS / Voice Pipeline (GPU-Accelerated)

If OpenClaw TTS is configured, the GPU PC can also run a local speech synthesis server (e.g., Piper, Coqui, or XTTS) on the 5080 while the 5090 handles LLM inference.

---

## Phase 5: Monitoring and Ongoing Testing

### 5.1 GPU Utilization During Inference

Run on the GPU PC during benchmarks:

```bash
# Live GPU monitoring (refresh every 1s)
watch -n1 nvidia-smi

# Detailed per-process GPU memory
nvidia-smi pmon -i 0,1 -s um -d 1
```

### 5.2 OpenClaw Health Check

From the Mac Mini:

```bash
# Verify OpenClaw can reach local models
openclaw models list --local
openclaw models status

# Probe channels and connectivity
openclaw channels status --probe
```

### 5.3 Thermal and Power Monitoring

```bash
# Temperature and power draw (important for sustained loads)
nvidia-smi --query-gpu=name,temperature.gpu,power.draw,power.limit \
  --format=csv -l 5
```

**Sustained load targets:**
- RTX 5090: < 85C GPU temp, ~450W TDP
- RTX 5080: < 83C GPU temp, ~360W TDP

---

## Quick-Start Checklist

1. [ ] Verify both GPUs with `nvidia-smi`
2. [ ] Install Ollama or vLLM on the GPU PC
3. [ ] Start inference server(s) bound to `0.0.0.0` with your models
4. [ ] Configure SSH tunnel or direct network access from Mac Mini
5. [ ] Add provider config to OpenClaw (`openclaw.json` or `openclaw config set`)
6. [ ] Run `openclaw models status` to verify connectivity
7. [ ] Run TPS benchmark script to establish baseline
8. [ ] Test context window limits
9. [ ] Try multi-model concurrent setup
10. [ ] Pick a daily-driver config (hybrid, local-only, or cost-optimized)
11. [ ] Monitor thermals during sustained use

---

## SSH Tunnel Setup (Mac Mini to GPU PC)

If the GPU PC is not directly reachable, forward the inference ports:

```bash
# Forward Ollama (11434) and vLLM (8000, 8001) ports
ssh -L 11434:127.0.0.1:11434 \
    -L 8000:127.0.0.1:8000 \
    -L 8001:127.0.0.1:8001 \
    user@gpu-pc

# Then use 127.0.0.1 in OpenClaw provider configs
```

For a persistent tunnel, use `autossh`:

```bash
autossh -M 0 -f -N \
  -L 11434:127.0.0.1:11434 \
  -L 8000:127.0.0.1:8000 \
  -L 8001:127.0.0.1:8001 \
  user@gpu-pc
```
