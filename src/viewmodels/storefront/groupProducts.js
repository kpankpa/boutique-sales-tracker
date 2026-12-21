// Storefront products are stored one row per sellable size. Shoppers expect to
// see one card per style, with the sizes selectable inside that card. These
// helpers group the flat catalogue rows the same way everywhere so the grid,
// quick-view drawer and wishlist never disagree about what belongs together.

export function normalizeProductName(name) {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export function productGroupKey(product) {
  const name = normalizeProductName(product?.name);
  const category = String(product?.category ?? '');
  const brand = normalizeProductName(product?.brand);
  const colorway = normalizeProductName(product?.colorway);
  return `${category}::${brand}::${name}::${colorway}`;
}

export function sortVariants(left, right) {
  return String(left.size || '').localeCompare(String(right.size || ''), undefined, { numeric: true })
    || (Number(left.price) || 0) - (Number(right.price) || 0)
    || (Number(left.id) || 0) - (Number(right.id) || 0);
}

// Two catalogue rows can share a size when a style was created twice. Pick one
// sellable row per size so the card never shows the same size pill twice.
export function dedupeBySize(variants = []) {
  const bySize = new Map();
  for (const variant of variants) {
    const key = variant.size || 'one-size';
    const current = bySize.get(key);
    if (!current) {
      bySize.set(key, variant);
      continue;
    }
    const score = (row) => (row.available ? 1000 : 0) + (Number(row.units) || 0);
    if (score(variant) > score(current)) bySize.set(key, variant);
  }
  return [...bySize.values()].sort(sortVariants);
}

// All rows that represent the same style as `product`.
export function variantsForProduct(products = [], product) {
  if (!product) return [];
  const key = productGroupKey(product);
  const matches = products.filter((row) => row && productGroupKey(row) === key);
  return dedupeBySize(matches);
}

function buildGroup(key, rawVariants) {
  const variants = dedupeBySize(rawVariants);
  const available = variants.filter((variant) => variant.available);
  const prices = variants.map((variant) => Number(variant.price) || 0);
  const pricedImage = available.find((variant) => variant.imageUrl)
    || variants.find((variant) => variant.imageUrl)
    || null;
  const primary = available[0] || variants[0];

  return {
    key,
    name: variants[0].name,
    brand: variants[0].brand || '',
    colorway: variants[0].colorway || '',
    category: variants[0].category,
    categoryLabel: variants[0].categoryLabel,
    sizeLabel: variants[0].sizeLabel || 'Size',
    featured: variants.some((variant) => Boolean(variant.featured)),
    newestAt: variants.reduce((latest, variant) => String(variant.createdAt || '') > latest ? String(variant.createdAt || '') : latest, ''),
    variants,
    availableVariants: available,
    anyAvailable: available.length > 0,
    sizes: variants.map((variant) => variant.size).filter(Boolean),
    availableUnits: variants.reduce((sum, variant) => sum + (Number(variant.units) || 0), 0),
    minPrice: prices.length ? Math.min(...prices) : 0,
    maxPrice: prices.length ? Math.max(...prices) : 0,
    // Representative values keep the card sensible before a size is picked.
    primary,
    imageUrl: pricedImage?.imageUrl || null
  };
}

export function groupProducts(products = []) {
  const groups = new Map();
  for (const product of products) {
    if (!product) continue;
    const key = productGroupKey(product);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(product);
  }
  return [...groups.entries()].map(([key, variants]) => buildGroup(key, variants));
}

// Merge colour-specific size groups into one model card while keeping each
// colourway's own size and stock rows available for visual selection.
export function groupProductModels(colorwayGroups = []) {
  const models = new Map();
  for (const group of colorwayGroups) {
    const key = `${String(group.category || '')}::${normalizeProductName(group.brand)}::${normalizeProductName(group.name)}`;
    if (!models.has(key)) models.set(key, []);
    models.get(key).push(group);
  }

  return [...models.entries()].map(([key, groups]) => {
    const colorways = [...groups].sort((left, right) => (
      Number(right.anyAvailable) - Number(left.anyAvailable)
      || String(left.colorway || '').localeCompare(String(right.colorway || ''))
    ));
    const first = colorways[0];
    const prices = colorways.flatMap((group) => group.variants.map((variant) => Number(variant.price) || 0));
    return {
      ...first,
      key,
      colorways,
      featured: colorways.some((group) => group.featured),
      anyAvailable: colorways.some((group) => group.anyAvailable),
      availableUnits: colorways.reduce((sum, group) => sum + group.availableUnits, 0),
      newestAt: colorways.reduce((latest, group) => String(group.newestAt || '') > latest ? String(group.newestAt || '') : latest, ''),
      minPrice: prices.length ? Math.min(...prices) : 0,
      maxPrice: prices.length ? Math.max(...prices) : 0
    };
  });
}
