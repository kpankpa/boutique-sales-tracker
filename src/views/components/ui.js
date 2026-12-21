'use client';

import { useEffect, useMemo, useState } from 'react';

export function Button({ children, variant = 'primary', className = '', ...props }) {
  return (
    <button className={`btn btn-${variant} ${className}`} {...props}>
      {children}
    </button>
  );
}

export function Field({ label, hint, error, children, required = false }) {
  const childRequired = required || Boolean(children?.props?.required);
  return (
    <label className="field">
      <span className="field-label">
        {label}
        {childRequired ? <span className="field-required" aria-hidden="true"> *</span> : null}
      </span>
      {children}
      {error ? <span className="field-error" role="status">{error}</span> : hint ? <span className="field-hint">{hint}</span> : null}
    </label>
  );
}

export function Input({ className = '', ...props }) {
  return <input className={`input ${className}`} {...props} />;
}

export function Select({ children, ...props }) {
  return (
    <select className="input" {...props}>
      {children}
    </select>
  );
}

export function Card({ title, subtitle, actions, children }) {
  return (
    <section className="card">
      {(title || actions) && (
        <header className="card-head">
          <div>
            {title && <h2 className="card-title">{title}</h2>}
            {subtitle && <p className="card-subtitle">{subtitle}</p>}
          </div>
          {actions}
        </header>
      )}
      {children}
    </section>
  );
}

export function Badge({ tone = 'neutral', children }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

export function DataTable({ columns, rows, empty = 'Nothing to show yet.', sortable = false, onSaveEdit, searchable = true }) {
  const [sortKey, setSortKey] = useState(null);
  const [sortDir, setSortDir] = useState('asc');
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState({});
  const [page, setPage] = useState(1);
  const pageSize = 10;
  const [editingId, setEditingId] = useState(null);
  const [draft, setDraft] = useState({});
  const [saving, setSaving] = useState(false);

  const startEdit = (row) => {
    if (!onSaveEdit) return;
    const initial = {};
    for (const column of columns) {
      if (column.editable) {
        initial[column.key] = column.editValue ? column.editValue(row) : (row[column.key] ?? '');
      }
    }
    setEditingId(row.id);
    setDraft(initial);
  };

  const cancelEdit = () => {
    setEditingId(null);
    setDraft({});
  };

  const saveEdit = async (row) => {
    if (!onSaveEdit || saving) return;
    setSaving(true);
    try {
      const done = await onSaveEdit(row, draft);
      if (done !== false) cancelEdit();
    } finally {
      setSaving(false);
    }
  };

  const setDraftValue = (key, value) => setDraft((current) => ({ ...current, [key]: value }));

  const filterOptions = useMemo(() => {
    const valuesByKey = new Map();
    for (const row of rows) {
      for (const [key, value] of Object.entries(row || {})) {
        if (value == null || !['string', 'boolean'].includes(typeof value)) continue;
        if (/^(id|.*(?:_id|time|date|reference|receipt|sku|code|phone|email|username|address|token|payload|details).*)$/i.test(key)) continue;
        if (typeof value === 'string' && !value.trim()) continue;
        if (!valuesByKey.has(key)) valuesByKey.set(key, new Map());
        const valueKey = String(value);
        valuesByKey.get(key).set(valueKey, value);
      }
    }
    return [...valuesByKey.entries()]
      .filter(([, values]) => values.size > 1 && values.size <= 12)
      .map(([key, values]) => ({
        key,
        label: columns.find((column) => column.filterKey === key || column.key === key)?.label
          || key.replace(/_/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase()),
        values: [...values.entries()].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }))
      }));
  }, [rows, columns]);

  const filteredRows = useMemo(() => {
    const needle = searchable ? query.trim().toLocaleLowerCase() : '';
    return rows.filter((row) => {
      if (needle) {
        const searchable = Object.values(row || {})
          .filter((value) => value == null || ['string', 'number', 'boolean'].includes(typeof value))
          .map((value) => String(value ?? ''))
          .join(' ')
          .toLocaleLowerCase();
        if (!searchable.includes(needle)) return false;
      }
      return filterOptions.every(({ key }) => !filters[key] || String(row[key]) === filters[key]);
    });
  }, [rows, query, filters, filterOptions, searchable]);

  const sortedRows = useMemo(() => {
    if (!sortable || !sortKey) return filteredRows;
    const column = columns.find((entry) => entry.key === sortKey);
    const valueOf = (row) => column?.sortValue ? column.sortValue(row) : row[sortKey];
    return [...filteredRows].sort((a, b) => {
      const left = valueOf(a);
      const right = valueOf(b);
      if (left == null && right == null) return 0;
      if (left == null) return 1;
      if (right == null) return -1;
      const result = typeof left === 'number' && typeof right === 'number'
        ? left - right
        : String(left).localeCompare(String(right), undefined, { numeric: true });
      return sortDir === 'asc' ? result : -result;
    });
  }, [filteredRows, columns, sortKey, sortDir, sortable]);

  const pageCount = Math.max(1, Math.ceil(sortedRows.length / pageSize));
  const pageRows = sortedRows.slice((page - 1) * pageSize, page * pageSize);
  const firstRow = sortedRows.length ? (page - 1) * pageSize + 1 : 0;
  const lastRow = Math.min(page * pageSize, sortedRows.length);

  const firstEditableKey = columns.find((column) => column.editable)?.key;

  const toggleSort = (key) => {
    if (!sortable) return;
    if (sortKey === key) {
      setSortDir((current) => (current === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
  };

  useEffect(() => {
    setPage((current) => Math.min(current, pageCount));
  }, [pageCount]);

  const changeQuery = (value) => { setQuery(value); setPage(1); };
  const changeFilter = (key, value) => {
    setFilters((current) => ({ ...current, [key]: value }));
    setPage(1);
  };

  return (
    <div className="admin-table">
      <div className="admin-table-tools">
        {searchable && <label className="admin-table-search">
          <span className="sr-only">Search records in this table</span>
          <Input type="search" value={query} onChange={(event) => changeQuery(event.target.value)} placeholder="Search records..." />
        </label>}
        <div className="admin-table-filters">
          {filterOptions.map(({ key, label, values }) => (
            <label key={key}>
              <span className="sr-only">Filter by {label}</span>
              <Select value={filters[key] || ''} onChange={(event) => changeFilter(key, event.target.value)} aria-label={`Filter by ${label}`}>
                <option value="">All {label.toLowerCase()}</option>
                {values.map(([valueKey, value]) => <option key={valueKey} value={valueKey}>{String(value)}</option>)}
              </Select>
            </label>
          ))}
        </div>
      </div>
      {!rows.length ? <EmptyState message={empty} /> : !sortedRows.length ? <EmptyState message="No records match your search and filters." /> : <>
      <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column.key} scope="col">
                {sortable && column.label ? (
                  <button type="button" className="table-sort" onClick={() => toggleSort(column.key)} aria-label={`Sort by ${column.label}`}>
                    {column.label}
                    <span className={sortKey === column.key ? 'sort-indicator active' : 'sort-indicator'}>
                      {sortKey === column.key ? (sortDir === 'asc' ? '↑' : '↓') : '↕'}
                    </span>
                  </button>
                ) : column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {pageRows.map((row, index) => {
            const isEditing = Boolean(onSaveEdit) && editingId != null && editingId === row.id;
            const helpers = {
              editing: isEditing,
              saving,
              draft,
              setDraftValue,
              startEdit: () => startEdit(row),
              saveEdit: () => saveEdit(row),
              cancelEdit
            };
            return (
              <tr key={row.id ?? index} className={isEditing ? 'editing' : ''}>
                {columns.map((column) => {
                  let content;
                  if (isEditing && column.editable) {
                    const value = draft[column.key];
                    content = column.editRender
                      ? column.editRender(value, (next) => setDraftValue(column.key, next), draft, row)
                      : (
                        <Input
                          type={column.editType || 'text'}
                          value={value ?? ''}
                          min={column.editType === 'number' ? '0' : undefined}
                          step={column.editType === 'number' ? 'any' : undefined}
                          onChange={(event) => setDraftValue(column.key, event.target.value)}
                          aria-label={`Edit ${column.label || column.key}`}
                          autoFocus={column.key === firstEditableKey}
                        />
                      );
                  } else {
                    content = column.render ? column.render(row, helpers) : row[column.key];
                  }
                  return (
                    <td
                      key={column.key}
                      data-label={column.label || ''}
                      onKeyDown={isEditing && column.editable ? (event) => {
                        if (event.key === 'Enter') { event.preventDefault(); saveEdit(row); }
                        if (event.key === 'Escape') { event.preventDefault(); cancelEdit(); }
                      } : undefined}
                    >
                      {content}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
      <div className="admin-table-pagination">
        <span>Showing {firstRow}–{lastRow} of {sortedRows.length}</span>
        <div className="row">
          <Button type="button" variant="secondary" onClick={() => setPage((current) => Math.max(1, current - 1))} disabled={page <= 1}>Previous</Button>
          <span className="admin-table-page-count">Page {page} of {pageCount}</span>
          <Button type="button" variant="secondary" onClick={() => setPage((current) => Math.min(pageCount, current + 1))} disabled={page >= pageCount}>Next</Button>
        </div>
      </div>
      </>}
    </div>
  );
}

export function EmptyState({ title, message }) {
  return (
    <div className="empty">
      {title && <strong>{title}</strong>}
      <p>{message}</p>
    </div>
  );
}

export function Modal({ title, onClose, children }) {
  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} onClick={(event) => event.stopPropagation()}>
        <header className="modal-head">
          <h2>{title}</h2>
          <Button variant="ghost" onClick={onClose} aria-label="Close dialog">
            ×
          </Button>
        </header>
        {children}
      </div>
    </div>
  );
}

function ShellIcon({ label }) {
  const common = { width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true };
  const key = String(label || '').toLowerCase();
  if (key.includes('admin')) {
    return <svg {...common}><path d="M12 3l7 3v5c0 5-3 7.5-7 9-4-1.5-7-4-7-9V6l7-3Z"/><path d="m9 12 2 2 4-5"/></svg>;
  }
  if (key.includes('install') || key.includes('setup')) {
    return <svg {...common}><path d="M14 7l3 3"/><path d="M3 21l6-2 9-9a2.1 2.1 0 0 0-3-3l-9 9-2 5Z"/></svg>;
  }
  return <svg {...common}><path d="M4 7h16"/><path d="M4 12h16"/><path d="M4 17h16"/></svg>;
}

export function Shell({ user, onSignOut, links = [], sessionExpiring = false, children }) {
  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand-wrap">
          <img src="/sneakwise-Logo-nobg.png" alt="Sneakwise" className="brand-logo" width={132} height={40} decoding="async" fetchPriority="high" />
          <span className="topbar-sub">{user?.name}</span>
        </div>
        <nav className="topnav">
          {links.map((link) => (
            <a key={link.href} href={link.href} className="topnav-link">
              <ShellIcon label={link.label} />
              <span>{link.label}</span>
            </a>
          ))}
          <Button variant="ghost" onClick={onSignOut} className="topnav-link">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/></svg>
            <span>Sign out</span>
          </Button>
        </nav>
      </header>
      <main className="main">
        {sessionExpiring && (
          <div className="alert alert-warn" role="status">
            Your session will expire soon. Save your work. You may need to sign in again.
          </div>
        )}
        {children}
      </main>
    </div>
  );
}
