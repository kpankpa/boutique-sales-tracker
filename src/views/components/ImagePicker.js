'use client';

import { useRef, useState } from 'react';
import { prepareProductImage, uploadProductImage } from '../../viewmodels/productImages';
import { Button } from './ui';

export function ImagePicker({ value = '', onChange, onError, compact = false, multiple = false, positions, onPositionsChange }) {
  const [busy, setBusy] = useState(false);
  const [localPositions, setLocalPositions] = useState([]);
  const dragRef = useRef(null);
  const suppressClickUntilRef = useRef(0);
  const values = multiple ? (Array.isArray(value) ? value : value ? [value] : []) : (value ? [value] : []);
  const photoPositions = Array.isArray(positions) ? positions : localPositions;

  const savePositions = (next) => {
    setLocalPositions(next);
    onPositionsChange?.(next);
  };

  const choose = async (event) => {
    const files = [...(event.target.files || [])];
    event.target.value = '';
    if (!files.length) return;
    const remaining = multiple ? Math.max(0, 8 - values.length) : 1;
    if (multiple && files.length > remaining) {
      onError?.(remaining
        ? `You can add ${remaining} more ${remaining === 1 ? 'photo' : 'photos'}. Remove a photo before selecting more.`
        : 'A product gallery can contain up to 8 photos.');
      return;
    }
    const selected = files.slice(0, remaining);
    if (!selected.length) { onError?.('A product gallery can contain up to 8 photos.'); return; }
    setBusy(true);
    try {
      const uploaded = [];
      for (const file of selected) {
        uploaded.push(await uploadProductImage(await prepareProductImage(file)));
        if (multiple) {
          onChange([...values, ...uploaded]);
          savePositions([...photoPositions, ...uploaded.map(() => ({ x: 50, y: 50 }))]);
        }
      }
      if (!multiple) onChange(uploaded[0]);
      onError?.('');
    } catch (failure) {
      onError?.(failure.message || 'The image could not be uploaded.');
    } finally {
      setBusy(false);
    }
  };

  const move = (index, direction) => {
    const next = [...values];
    [next[index], next[index + direction]] = [next[index + direction], next[index]];
    onChange(next);
    const nextPositions = Array.from({ length: next.length }, (_, itemIndex) => photoPositions[itemIndex] || ({ x: 50, y: 50 }));
    [nextPositions[index], nextPositions[index + direction]] = [nextPositions[index + direction], nextPositions[index]];
    savePositions(nextPositions);
  };

  const updatePositionFromDrag = (event) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - drag.startX;
    const deltaY = event.clientY - drag.startY;
    if (!drag.moved && Math.hypot(deltaX, deltaY) < 4) return;
    drag.moved = true;
    const x = drag.overflowX > 0.5
      ? Math.max(0, Math.min(100, drag.position.x - (deltaX / drag.overflowX) * 100))
      : drag.position.x;
    const y = drag.overflowY > 0.5
      ? Math.max(0, Math.min(100, drag.position.y - (deltaY / drag.overflowY) * 100))
      : drag.position.y;
    const next = Array.from({ length: values.length }, (_, index) => photoPositions[index] || ({ x: 50, y: 50 }));
    next[drag.index] = { x: Math.round(x), y: Math.round(y) };
    savePositions(next);
  };

  const beginDrag = (event, index) => {
    if (!multiple || values.length === 0 || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const bounds = event.currentTarget.getBoundingClientRect();
    const image = event.currentTarget.querySelector('img');
    const naturalWidth = image?.naturalWidth || bounds.width;
    const naturalHeight = image?.naturalHeight || bounds.height;
    const coverScale = Math.max(bounds.width / naturalWidth, bounds.height / naturalHeight);
    try { event.currentTarget.setPointerCapture?.(event.pointerId); } catch {}
    dragRef.current = {
      pointerId: event.pointerId,
      index,
      startX: event.clientX,
      startY: event.clientY,
      overflowX: Math.max(0, naturalWidth * coverScale - bounds.width),
      overflowY: Math.max(0, naturalHeight * coverScale - bounds.height),
      position: photoPositions[index] || { x: 50, y: 50 },
      moved: false
    };
  };

  const endDrag = (event) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (drag.moved) suppressClickUntilRef.current = Date.now() + 300;
    try {
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {}
    dragRef.current = null;
  };

  const suppressDragClick = (event) => {
    if (Date.now() > suppressClickUntilRef.current) return;
    suppressClickUntilRef.current = 0;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <div className={compact ? 'image-picker compact' : 'image-picker'}>
      {values.length ? (
        <div className={multiple ? 'image-gallery-previews' : ''}>
          {values.map((url, index) => {
            const position = photoPositions[index] || { x: 50, y: 50 };
            return <div className="image-gallery-item" key={`${index}-${url.slice(0, 50)}`} onClickCapture={suppressDragClick}>
              <div
                className={`image-focus-frame${multiple ? ' is-draggable' : ''}`}
                onPointerDown={(event) => beginDrag(event, index)}
                onPointerMove={(event) => { event.stopPropagation(); updatePositionFromDrag(event); }}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                onLostPointerCapture={() => { dragRef.current = null; }}
                onDragStart={(event) => event.preventDefault()}
                title={multiple ? 'Drag the photo to change its focus in the shop' : undefined}
              >
                <img className="image-preview" src={url} alt={`Product photo ${index + 1}`} draggable="false" style={{ objectPosition: `${position.x ?? 50}% ${position.y ?? 50}%` }} />
                {multiple && <span className="image-focus-hint">Drag to focus</span>}
              </div>
              {multiple && <small>{index === 0 ? 'Main image' : `Photo ${index + 1}`}</small>}
              {multiple && <div className="row">
                {index > 0 && <Button type="button" variant="ghost" onClick={() => move(index, -1)}>Move left</Button>}
                {index < values.length - 1 && <Button type="button" variant="ghost" onClick={() => move(index, 1)}>Move right</Button>}
                <Button type="button" variant="ghost" onClick={() => { onChange(values.filter((_, itemIndex) => itemIndex !== index)); savePositions(photoPositions.filter((_, itemIndex) => itemIndex !== index)); }}>Remove</Button>
                {(position.x !== 50 || position.y !== 50) && <Button type="button" variant="ghost" onClick={() => { const next = Array.from({ length: values.length }, (_, itemIndex) => photoPositions[itemIndex] || ({ x: 50, y: 50 })); next[index] = { x: 50, y: 50 }; savePositions(next); }}>Center</Button>}
              </div>}
            </div>;
          })}
        </div>
      ) : (
        <div className="image-preview image-empty" aria-hidden="true">No photo</div>
      )}
      <div className="row">
        <label className={`btn btn-secondary image-upload-button${busy || (multiple && values.length >= 8) ? ' is-disabled' : ''}`} aria-disabled={busy || (multiple && values.length >= 8)}>
          {busy ? 'Uploading...' : multiple ? `Add photos (${values.length}/8)` : 'Choose photo'}
          <input type="file" accept="image/jpeg,image/png,image/webp" multiple={multiple} onChange={choose} disabled={busy || (multiple && values.length >= 8)} hidden />
        </label>
        {!multiple && value && <Button type="button" variant="ghost" onClick={() => onChange('')} disabled={busy}>Remove</Button>}
      </div>
      {!compact && <small className="muted">{multiple ? 'JPEG, PNG or WebP. Resized before upload. Drag each preview to choose its focus. First photo is the main image.' : 'JPEG, PNG or WebP. Resized before upload.'}</small>}
    </div>
  );
}
