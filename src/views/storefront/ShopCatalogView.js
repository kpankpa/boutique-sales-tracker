'use client';

import { useMemo, useState } from 'react';
import { useStorefront } from './StorefrontProvider';
import ProductCard from './ProductCard';
import BrandLoader from '../components/BrandLoader';
import { groupProductModels, groupProducts, normalizeProductName } from '../../viewmodels/storefront/groupProducts';
import { money } from '../../viewmodels/storefront/cartMath';

export default function ShopCatalogView() {
  const { catalog, loading, error } = useStorefront();
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [size, setSize] = useState('all');
  const [brand, setBrand] = useState('all');
  const [colorway, setColorway] = useState('all');
  const [minimumPrice, setMinimumPrice] = useState('');
  const [maximumPrice, setMaximumPrice] = useState('');
  const [availableOnly, setAvailableOnly] = useState(false);
  const [sort, setSort] = useState('featured');

  const categories = useMemo(() => {
    const used = new Set(catalog.products.map((product) => product.category));
    return catalog.categories.filter((item) => used.has(item.id));
  }, [catalog]);

  const sizes = useMemo(() => {
    const rows = category === 'all'
      ? catalog.products
      : catalog.products.filter((product) => product.category === category);
    return [...new Set(rows.map((product) => product.size).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }, [catalog.products, category]);

  const brands = useMemo(() => [...new Set(catalog.products.map((product) => product.brand).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [catalog.products]);
  const colorways = useMemo(() => [...new Set(catalog.products.map((product) => product.colorway).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [catalog.products]);

  const baseGroups = useMemo(() => {
    const q = normalizeProductName(search);
    return groupProducts(catalog.products).filter((group) => {
      if (category !== 'all' && group.category !== category) return false;
      if (size !== 'all' && !group.variants.some((variant) => variant.size === size)) return false;
      if (brand !== 'all' && group.brand !== brand) return false;
      if (colorway !== 'all' && !group.variants.some((variant) => variant.colorway === colorway)) return false;
      if (availableOnly && !group.anyAvailable) return false;
      if (minimumPrice !== '' && group.maxPrice < Number(minimumPrice)) return false;
      if (maximumPrice !== '' && group.minPrice > Number(maximumPrice)) return false;
      if (!q) return true;
      return [
        group.name,
        group.brand,
        ...group.variants.map((variant) => variant.colorway),
        group.categoryLabel,
        group.sizeLabel,
        ...group.variants.map((variant) => variant.sku),
        ...group.variants.map((variant) => variant.size)
      ].some((value) => normalizeProductName(value).includes(q));
    });
  }, [catalog.products, search, category, size, brand, colorway, minimumPrice, maximumPrice, availableOnly]);

  const modelGroups = useMemo(() => groupProductModels(baseGroups), [baseGroups]);
  const featuredProducts = useMemo(() => modelGroups.filter((group) => group.featured), [modelGroups]);

  const products = useMemo(() => {
    if (sort === 'price-asc') return [...modelGroups].sort((a, b) => a.minPrice - b.minPrice);
    if (sort === 'price-desc') return [...modelGroups].sort((a, b) => b.maxPrice - a.maxPrice);
    if (sort === 'newest') return [...modelGroups].sort((a, b) => b.newestAt.localeCompare(a.newestAt));
    if (sort === 'name') return [...modelGroups].sort((a, b) => `${a.brand} ${a.name}`.localeCompare(`${b.brand} ${b.name}`));
    return [...modelGroups].sort((a, b) => Number(b.featured) - Number(a.featured) || a.name.localeCompare(b.name));
  }, [modelGroups, sort]);

  const clearFilters = () => {
    setSearchInput(''); setSearch(''); setCategory('all'); setSize('all'); setBrand('all');
    setColorway('all'); setMinimumPrice(''); setMaximumPrice(''); setAvailableOnly(false); setSort('featured');
  };

  const activeFilterCount = [
    size !== 'all', brand !== 'all', colorway !== 'all',
    minimumPrice !== '', maximumPrice !== '', availableOnly
  ].filter(Boolean).length;

  const selectCategory = (id) => {
    setCategory(id);
    setSize('all');
  };

  return (
    <div className="shop-page">
      <section className="shop-hero">
        <img
          className="shop-hero-image"
          src={catalog.posterImageUrl || '/poster/Sneakwise-poster.png'}
          alt=""
          aria-hidden="true"
          fetchPriority={catalog.posterImageUrl ? 'high' : undefined}
        />
        <div className="shop-hero-overlay" aria-hidden="true" />
        <div className="shop-hero-frame" aria-hidden="true">
          <span className="shop-hero-frame-corner shop-hero-frame-top-left" />
          <span className="shop-hero-frame-corner shop-hero-frame-top-right" />
          <span className="shop-hero-frame-corner shop-hero-frame-bottom-left" />
          <span className="shop-hero-frame-corner shop-hero-frame-bottom-right" />
        </div>
        <div className="shop-hero-content">
          <div className="shop-hero-copy">
            <span className="shop-eyebrow">Sneakwise, Ghana</span>
            <h1>Find your next pair.</h1>
            <p>Shop authentic sneakers and slides in your size. Checkout securely online, with no account needed.</p>
          </div>
          <div className="shop-hero-actions">
            <a className="btn btn-primary" href="#pairs">Shop collection</a>
          </div>
        </div>
      </section>

      {featuredProducts.length > 0 && (
        <section className="shop-featured-section" id="featured">
          <div className="shop-featured-head">
            <div>
              <span className="shop-eyebrow">Curated selection</span>
              <h2>Featured styles</h2>
            </div>
            <a href="#pairs">View all products</a>
          </div>
          <section className="shop-featured-grid" aria-label="Featured products">
            {featuredProducts.map((group) => (
              <article key={group.key} className="shop-featured-card">
                <div className="shop-featured-media">
                  {group.imageUrl ? (
                    <img src={group.imageUrl} alt={group.name} loading="lazy" decoding="async" style={{ objectPosition: `${group.primary?.imagePositions?.[0]?.x ?? 50}% ${group.primary?.imagePositions?.[0]?.y ?? 50}%` }} />
                  ) : (
                    <div className="shop-product-placeholder" aria-hidden="true">👟</div>
                  )}
                  {!group.anyAvailable && <span className="shop-badge shop-badge-top shop-badge-sold">Sold out</span>}
                  {group.featured && <span className="shop-badge shop-badge-top-right shop-badge-featured">Featured</span>}
                </div>
                <div className="shop-featured-body">
                  <span className="shop-featured-category">{group.categoryLabel}</span>
                  <h3><a href={`/shop/product/${group.primary.id}`}>{group.name}</a></h3>
                  {group.colorways?.length > 1 && (
                    <div className="shop-featured-colorways" aria-label="Colourways">
                      {group.colorways.map((colorway) => {
                        const target = colorway.primary || colorway.variants[0];
                        return (
                          <a
                            key={colorway.key}
                            href={target ? `/shop/product/${target.id}` : '#'}
                            className="shop-featured-colorway"
                            title={colorway.colorway}
                            aria-label={`View ${colorway.colorway}`}
                          >
                            {colorway.imageUrl ? (
                              <img src={colorway.imageUrl} alt="" loading="lazy" />
                            ) : (
                              <span>{colorway.colorway.slice(0, 2).toUpperCase()}</span>
                            )}
                          </a>
                        );
                      })}
                    </div>
                  )}
                  <span className="shop-featured-price">{money(group.minPrice)}</span>
                </div>
              </article>
            ))}
          </section>
        </section>
      )}

      <section className="shop-filters" id="pairs" aria-label="Product filters">
        <div className="shop-filter-row">
          <form
            className="shop-catalog-search"
            role="search"
            onSubmit={(event) => {
              event.preventDefault();
              setSearch(searchInput.trim());
            }}
          >
            <input
              className="input"
              type="search"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="Search model, brand, colorway, or code"
              aria-label="Search products"
            />
            <button type="submit" className="btn btn-secondary">Search</button>
          </form>
          <select
            className="input"
            value={sort}
            onChange={(event) => setSort(event.target.value)}
            aria-label="Sort products"
          >
            <option value="featured">Featured</option>
            <option value="newest">Newest</option>
            <option value="name">Name: A to Z</option>
            <option value="price-asc">Price: low to high</option>
            <option value="price-desc">Price: high to low</option>
          </select>
        </div>
        <div className="shop-chips" role="group" aria-label="Categories">
          <button
            type="button"
            className={category === 'all' ? 'active' : ''}
            onClick={() => selectCategory('all')}
          >
            All pairs
          </button>
          {categories.map((item) => (
            <button
              key={item.id}
              type="button"
              className={category === item.id ? 'active' : ''}
              onClick={() => selectCategory(item.id)}
            >
              {item.name}
            </button>
          ))}
        </div>
        <details className="shop-advanced-filters">
          <summary>
            <span>Filters{activeFilterCount ? ` (${activeFilterCount} active)` : ''}</span>
          </summary>
          <div className="shop-advanced-filter-grid">
            <label><span>Size</span><select className="input" value={size} onChange={(event) => setSize(event.target.value)} aria-label="Filter by size">
              <option value="all">All sizes</option>
              {sizes.map((value) => <option key={value} value={value}>{value}</option>)}
            </select></label>
            <label><span>Brand</span><select className="input" value={brand} onChange={(event) => setBrand(event.target.value)} aria-label="Filter by brand">
              <option value="all">All brands</option>
              {brands.map((value) => <option key={value} value={value}>{value}</option>)}
            </select></label>
            <label><span>Colour</span><select className="input" value={colorway} onChange={(event) => setColorway(event.target.value)} aria-label="Filter by colourway">
              <option value="all">All colours</option>
              {colorways.map((value) => <option key={value} value={value}>{value}</option>)}
            </select></label>
            <label><span>Minimum price</span><input className="input" type="number" min="0" step="1" inputMode="numeric" placeholder="GHS min" value={minimumPrice} onChange={(event) => setMinimumPrice(event.target.value)} /></label>
            <label><span>Maximum price</span><input className="input" type="number" min="0" step="1" inputMode="numeric" placeholder="GHS max" value={maximumPrice} onChange={(event) => setMaximumPrice(event.target.value)} /></label>
            <label className="shop-available-filter"><input type="checkbox" checked={availableOnly} onChange={(event) => setAvailableOnly(event.target.checked)} /> In stock only</label>
            {activeFilterCount > 0 && <button type="button" className="btn btn-ghost shop-clear-filters" onClick={clearFilters}>Clear filters</button>}
          </div>
        </details>
      </section>

      <div className="shop-result-line">
        <strong>{loading ? 'Getting the collection ready...' : `${products.length} ${products.length === 1 ? 'style' : 'styles'}`}</strong>
        <span>Prices shown in GHS. Secure online checkout.</span>
      </div>

      {error ? <div className="alert alert-error" role="status">{error}</div> : null}

      {loading ? (
        <BrandLoader label="Loading the collection" />
      ) : products.length === 0 ? (
        <div className="shop-empty">
          <strong>No products found</strong>
          <p>Try a different size, category, or search term.</p>
          <button type="button" className="btn btn-secondary" onClick={clearFilters}>
            Clear filters
          </button>
        </div>
      ) : (
        <section className="shop-product-grid" aria-label="Products">
          {products.map((group) => <ProductCard key={group.key} group={group} />)}
        </section>
      )}
    </div>
  );
}
