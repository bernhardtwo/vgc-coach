# ADR-0003 — LLM local con Ollama tras endpoint OpenAI-compatible

Estado: Aceptada — 2026-06-23

## Contexto
Queremos correr local (privacidad, coste cero de API) y poder cambiar de
proveedor sin tocar el resto.

## Decisión
Ollama en `http://localhost:11434/v1` detrás de una interfaz `LLMClient`. Default
`gemma4:12b`, `num_ctx` 32768, `temperature` 0.2. Requiere Ollama 0.22+.

## Consecuencias
- Privacidad y coste cero; proveedor intercambiable tras la interfaz.
- Calidad y latencia atadas al hardware local.
- Dependemos de versiones recientes de Ollama (ver riesgo de JSON en Gemma 4).
