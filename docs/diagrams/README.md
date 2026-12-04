# Diagrams of the current build

These PlantUML diagrams describe the current Python (FastAPI and SQLite) and React build as the code runs, not the proposed interfaces in section 4 of the [product spec](../PRODUCT_SPEC_v1.0.md). The diagrams in [`features/guided-monthly-review/diagrams/`](../../features/guided-monthly-review/diagrams/) describe the earlier Java, Spring Boot, Expo and H2 build and are kept as history.

| Diagram | Type | What it shows | Update it when you change |
|---|---|---|---|
| [`architecture.puml`](architecture.puml) | Component | The browser app and its CSV conversion, the Vite proxy, the parts of `app.py`, the SQLite file, the guidance and sample files, Ollama, and the two evaluation scripts | A route, a model call, or how a script runs the API |
| [`data-model.puml`](data-model.puml) | Entity | The six SQLite tables, the columns `initialize()` adds as migrations, and what increases each revision counter | `initialize()`, or which routes increase a counter |
| [`import-statement.puml`](import-statement.puml) | Sequence | UC-01: converting a bank's format in the browser, the preview, the consent step, the CSV checks, replay detection, saved category rules, the inserts, and the requests the UI makes afterwards | `import_statement()`, `preview_import()`, `check_csv()`, `ImportDialog` or `commitImport()` in `App.jsx`, or `csv.js` |
| [`ask-anix.puml`](ask-anix.puml) | Activity | UC-05: every check in `POST /api/chat`, in order, and which one produces each fixed reply or error | `chat()` or `retrieve_transactions()`; also update [`../API.md`](../API.md#post-apichat) |
| [`review-lifecycle.puml`](review-lifecycle.puml) | State | The stored review statuses, and the status `GET /api/agent-reviews/{id}` reports instead when it is read | `review_worker()`, `get_review()`, the timeouts, or the startup reset in `initialize()` |
| [`use-cases.puml`](use-cases.puml) | Use case | UC-01 to UC-06 from the product spec, plus features the spec does not number: a savings goal, category suggestions, the import preview, mapping a bank's format, changing similar rows, and deleting one statement | A use case in the spec, or a feature the UI adds or removes |

## Rendering

The earlier diagrams keep an `.svg` beside each `.puml`, and their feature README embeds the SVGs. To do the same here, render with [PlantUML](https://plantuml.com/), which needs Java:

```sh
java -jar plantuml.jar -tsvg "docs/diagrams/*.puml"
```

The command is the same in PowerShell, because PlantUML expands the quoted pattern itself. It writes each SVG beside its source. To check the syntax without writing any files, use `-checkonly` in place of `-tsvg`.

The sequence and activity diagrams need only Java. The component, entity, state and use-case diagrams also need a layout engine: install Graphviz, or add `!pragma layout smetana` as the second line of those files to use the engine built into PlantUML. Its layout can differ slightly from Graphviz.

The PlantUML extension for VS Code can preview and export these files as well.

## Conventions

- Use plain PlantUML with no themes or skin parameters, like the earlier diagrams.
- Name the function, route, or column a label describes, so a search of the code finds it.
- Keep the files ASCII. PlantUML reads a file in the platform's default encoding unless it is given `-charset UTF-8`.
