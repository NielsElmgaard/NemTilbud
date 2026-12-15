import { inArray } from "drizzle-orm";
import type { AppDatabase } from "./database.js";
import { categories, products } from "./schema.js";

export interface HydratedProductRecord {
  id: string;
  name: string;
  brand: string | null;
  categoryId: string;
}

export interface HydratedCategoryRecord {
  id: string;
  name: string;
}

export interface HydratedProductsAndCategories {
  productsById: Map<string, HydratedProductRecord>;
  categoriesById: Map<string, HydratedCategoryRecord>;
}

/**
 * Batch-hydrates canonical Products and Categories (including each Product's
 * fallback categoryId) in at most two SQLite queries.
 */
export async function hydrateProductsAndCategories(
  db: AppDatabase,
  productIds: ReadonlySet<string>,
  initialCategoryIds: ReadonlySet<string>,
): Promise<HydratedProductsAndCategories> {
  const categoryIds = new Set<string>(initialCategoryIds);
  const productsById = new Map<string, HydratedProductRecord>();

  if (productIds.size > 0) {
    const productRows = await db.db
      .select({
        id: products.id,
        name: products.name,
        brand: products.brand,
        categoryId: products.categoryId,
      })
      .from(products)
      .where(inArray(products.id, [...productIds]))
      .all();

    for (const product of productRows) {
      productsById.set(product.id, product);
      categoryIds.add(product.categoryId);
    }
  }

  const categoriesById = new Map<string, HydratedCategoryRecord>();
  if (categoryIds.size > 0) {
    const categoryRows = await db.db
      .select({ id: categories.id, name: categories.name })
      .from(categories)
      .where(inArray(categories.id, [...categoryIds]))
      .all();

    for (const category of categoryRows) {
      categoriesById.set(category.id, category);
    }
  }

  return { productsById, categoriesById };
}
