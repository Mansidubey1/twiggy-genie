# Dataset Documentation

## Official Challenge Dataset

Twiggy Genie uses the **official challenge dataset** provided in the `data_given/` directory.

The active seed command:

```bash
npm run seed
```

imports the official dataset through `scripts/seed.ts`.

### Dataset Overview

| Dataset | Records | Description |
|---|---:|---|
| Restaurants | 120 | Restaurants identified by `R001`–`R120` |
| Dishes | 3,000 | Dishes identified by `D0001`–`D3000` |
| Evaluation Intents | 40 | Intent examples used for evaluation |

Each restaurant has 25 associated dishes.

### Dataset Files

The `data_given/` directory contains the official challenge data:

- `restaurants.json` / `restaurants.csv` — Restaurant information.
- `dishes.json` / `dishes.csv` — Menu and dish information.
- `intents.json` — Evaluation intents.
- `README.md` — Original dataset documentation.

The original official dataset is used as the source of truth for database seeding and evaluation.

## Restaurant Data

Restaurant records contain information such as:

| Field | Description |
|---|---|
| `id` | Unique restaurant identifier (`R001`–`R120`) |
| `city` | City where the restaurant operates |
| `cuisine` | Restaurant cuisine |
| `description` | Restaurant description |
| `lat` / `lng` | Geographic coordinates |
| `rating` | Restaurant rating |
| `open_hours` | Operating hours |
| `is_open` | Restaurant availability status |
| `price_band` | Restaurant price category |

## Dish Data

Dish records contain information such as:

| Field | Description |
|---|---|
| `id` | Unique dish identifier (`D0001`–`D3000`) |
| `restaurant_id` | Associated restaurant identifier |
| `name` | Dish name |
| `description` | Dish description |
| `veg_type` | `veg`, `egg`, or `nonveg` |
| `spice_level` | Numeric spice classification |
| `allergens` | Allergen information provided in the dataset |
| `price` | Dish price in INR |

The application maps the official dataset fields into its internal data model during seeding.

## Evaluation Dataset

The official `intents.json` file contains 40 evaluation intents used to validate food-ordering behavior and application guardrails.

These intents help test scenarios involving restaurant discovery, dietary preferences, menu selection, ordering, and other supported workflows.

## Data Validation

The seed process validates and imports the official dataset into the SQLite database.

Expected import summary:

```text
Official Twiggy dataset imported successfully.
Restaurants imported: 120
Dishes imported: 3000
Evaluation intents validated: 40
```

## Synthetic Fallback Dataset

The JSON files in this `data/` directory were generated earlier using:

```bash
npm run dataset:generate
```

They represent the original deterministic synthetic fallback dataset and are retained for reference and development purposes.

**Important:** The synthetic fallback is not the active challenge dataset. The application uses the official files in `data_given/` when executing the standard seed command.
