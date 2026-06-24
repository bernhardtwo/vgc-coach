# ADR-0009 — Coach LLM: una llamada por partida, prompt y endpoint

Estado: Aceptada — 2026-06-24

## Contexto
Fase 4 conecta el modelo local sobre el dump de `coach analyze` para producir el
`CoachReport`. La tesis tool-grounded (ADR-0001) manda: el modelo razona sobre
hechos ya calculados, no los inventa. Tres decisiones reales surgieron.

## Decisión

### 1. Una sola llamada por partida
El resumen estructurado completo de la partida (todos los turnos) entra en un
prompt y el modelo devuelve el reporte de una vez. El loop agéntico por turno
(una llamada por turno, herramientas en vivo) queda diferido: con `num_ctx`
32768 la partida entera cabe y una llamada es más simple, barata y reproducible.

### 2. El prompt se serializa desde los campos estructurados, sin el `desc` crudo
El contenido de usuario es un render compacto del bundle de `analyze` (estado,
acciones, daño esperado con su denominador y supuestos, daño observado, orden de
velocidad, efectividad y los huecos esperado-vs-observado ya marcados). El string
`desc` de @smogon/calc se excluye a propósito: bajo un maxHP fijado es
auto-contradictorio (dice "0 HP" junto a un % contra el HP real), así que las
líneas legibles se regeneran desde los campos. El contrato de salida es Pydantic
(ADR-0004): se pasa el JSON schema al `format` de Ollama y se valida; si el
parseo/validación falla, se reintenta UNA vez devolviéndole el error.

### 3. Endpoint nativo de Ollama, no el `/v1` OpenAI-compatible
La impl llama a `/api/chat`, no a `/v1/chat/completions`. `num_ctx` (sin él
Ollama trunca Gemma 4 a 4K en silencio y se come el dump) y la salida
estructurada vía `format` son opciones SOLO nativas. Un `OLLAMA_BASE_URL`
terminado en `/v1` (el default documentado en ADR-0003) se normaliza al raíz, así
que la config existente sigue funcionando.

### 4. Reglas duras + few-shot; pensamiento desactivado
El system prompt fija reglas duras en orden de prioridad (idioma español, no
inventar, manejo de Ilusión, no recitar campos crudos, concisión) con un few-shot
de un misplay bien escrito; la adherencia se apoya en eso, no en la cadena de
pensamiento. Gemma 4 es un modelo "thinking": su razonamiento se descarta (leemos
`content`) y solo añade latencia, así que se envía `think: false` por defecto. La
incertidumbre de Ilusión viaja del state al volcado (`identity_uncertain`) para
que el modelo no atribuya un golpe a un Pokémon disfrazado.

## Consecuencias
- Reporte de una partida completa en una llamada; el detalle por turno (loop
  agéntico) es trabajo futuro si hiciera falta más profundidad.
- El prompt y el schema acoplan código y modelo; cambiarlos obliga a tocar ambos.
- Atados a un Ollama reciente con `/api/chat` + `format` (0.5+); el error es claro
  y accionable si falta el daemon o el modelo. El proveedor sigue intercambiable
  tras `LLMClient`.
