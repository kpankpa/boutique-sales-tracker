'use client';

import { useMemo, useState } from 'react';
import { useStorefront } from './StorefrontProvider';
import ProductCard from './ProductCard';
import BrandLoader from '../components/BrandLoader';
import { groupProducts, normalizeProductName } from '../../viewmodels/storefront/groupProducts';
import { money } from '../../viewmodels/storefront/cartMath';

export default function ShopCatalogView() {
  const { catalog, loading, error } = useStorefront();
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [size, setSize] = useState('all');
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

  const baseGroups = useMemo(() => {
    const q = normalizeProductName(search);
    return groupProducts(catalog.products).filter((group) => {
      if (category !== 'all' && group.category !== category) return false;
      if (size !== 'all' && !group.variants.some((variant) => variant.size === size)) return false;
      if (!q) return true;
      return [
        group.name,
        group.categoryLabel,
        group.sizeLabel,
        ...group.variants.map((variant) => variant.sku),
        ...group.variants.map((variant) => variant.size)
      ].some((value) => normalizeProductName(value).includes(q));
    });
  }, [catalog.products, search, category, size]);

  const featuredProducts = useMemo(() => baseGroups.filter((group) => group.featured), [baseGroups]);

  const products = useMemo(() => {
    if (sort === 'price-asc') return [...baseGroups].sort((a, b) => a.minPrice - b.minPrice);
    if (sort === 'price-desc') return [...baseGroups].sort((a, b) => b.maxPrice - a.maxPrice);
    return baseGroups;
  }, [baseGroups, sort]);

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
                    <img src={group.imageUrl} alt={group.name} />
                  ) : (
                    <div className="shop-product-placeholder" aria-hidden="true">👟</div>
                  )}
                  {!group.anyAvailable && <span className="shop-badge shop-badge-top shop-badge-sold">Sold out</span>}
                  {group.featured && <span className="shop-badge shop-badge-top-right shop-badge-featured">Featured</span>}
                </div>
                <div className="shop-featured-body">
                  <span className="shop-featured-category">{group.categoryLabel}</span>
                  <h3><a href={`/shop/product/${group.primary.id}`}>{group.name}</a></h3>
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
              placeholder="Search by model or code"
              aria-label="Search products"
            />
            <button type="submit" className="btn btn-secondary">Search</button>
          </form>
          <select
            className="input"
            value={size}
            onChange={(event) => setSize(event.target.value)}
            aria-label="Filter by size"
          >
            <option value="all">All sizes</option>
            {sizes.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
          <select
            className="input"
            value={sort}
            onChange={(event) => setSort(event.target.value)}
            aria-label="Sort products"
          >
            <option value="featured">Featured</option>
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
          <button type="button" className="btn btn-secondary" onClick={() => { setSearchInput(''); setSearch(''); setCategory('all'); setSize('all'); }}>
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
