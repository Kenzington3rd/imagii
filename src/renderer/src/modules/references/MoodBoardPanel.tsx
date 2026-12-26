import { useEffect, useMemo, useState } from 'react'
import toast from 'react-hot-toast'
import { useNavigate } from 'react-router-dom'
import { countOf } from '@shared/plural'
import { useReferencesStore } from './state/referencesStore'
import { useCanvasStore, makeReferenceLayer } from '../image-studio/state/canvasStore'
import { NameDialog } from '../../components/NameDialog'
import { PanelHeader } from '../../components/PanelHeader'
import { reportFailure } from '../../lib/reportFailure'
import { Icon } from '../../components/Icon'
import type { MoodBoardItem } from '@shared/search'
import { ERROR_TOAST_MS } from '@shared/userFacingError'

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error ?? new Error('Read failed'))
    reader.readAsDataURL(blob)
  })
}

export function MoodBoardPanel(): JSX.Element {
  const collections = useReferencesStore((s) => s.collections)
  const selectedCollectionId = useReferencesStore((s) => s.selectedCollectionId)
  const refreshCollections = useReferencesStore((s) => s.refreshCollections)
  const createCollection = useReferencesStore((s) => s.createCollection)
  const renameCollection = useReferencesStore((s) => s.renameCollection)
  const deleteCollection = useReferencesStore((s) => s.deleteCollection)
  const selectCollection = useReferencesStore((s) => s.selectCollection)
  const removeFromCollection = useReferencesStore((s) => s.removeFromCollection)
  const addCanvasLayer = useCanvasStore((s) => s.addLayer)
  const [refreshing, setRefreshing] = useState(false)
  // T-110: cached paths that turned out to have no picture behind them. Keyed
  // by path, so a re-fetched thumbnail (a new file) starts clean.
  const [missingPaths, setMissingPaths] = useState<ReadonlySet<string>>(new Set())
  const markMissing = (paths: string[]): void =>
    setMissingPaths((prev) => new Set([...prev, ...paths]))
  const isUncached = (item: MoodBoardItem): boolean =>
    !item.cachedThumbPath || missingPaths.has(item.cachedThumbPath)
  const navigate = useNavigate()

  function loadImageDimensions(src: string): Promise<{ width: number; height: number }> {
    return new Promise((resolve, reject) => {
      const img = new Image()
      img.crossOrigin = 'anonymous'
      img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight })
      img.onerror = () => reject(new Error('Could not decode reference image'))
      img.src = src
    })
  }

  /** T-110 — the canvas only ever gets the copy already on this computer. It
   *  is stored with the project's pictures first, because the thumbnail cache
   *  can be cleared and a saved layer must not go with it. */
  async function sendToCanvas(item: MoodBoardItem): Promise<void> {
    try {
      const path = item.cachedThumbPath
      const cached =
        path && !missingPaths.has(path)
          ? await fetch(window.api.video.fileUrl(path), { cache: 'no-store' })
          : null
      if (!cached?.ok) {
        if (path) markMissing([path])
        toast.error("This picture isn't cached yet — refresh thumbnails first", {
          duration: ERROR_TOAST_MS
        })
        return
      }
      const dataUrl = await readAsDataUrl(await cached.blob())
      const src = window.api.video.fileUrl(await window.api.image.storeAsset({ dataUrl }))
      const dims = await loadImageDimensions(src)
      const maxDim = 800
      const scale = Math.min(1, maxDim / Math.max(dims.width, dims.height))
      addCanvasLayer(
        makeReferenceLayer(src, dims.width * scale, dims.height * scale, item.title)
      )
      toast.success("Added to canvas as a reference — it won't be in your export")
      navigate('/image')
    } catch (err) {
      reportFailure(err, { failed: "Couldn't add that image to the canvas." })
    }
  }

  async function onRefreshThumbs(boardId: string): Promise<void> {
    setRefreshing(true)
    try {
      const board = await window.api.moodboard.refreshThumbs(boardId)
      await refreshCollections()
      setMissingPaths(new Set())
      if (board && board.items.every((i) => i.cachedThumbPath)) {
        toast.success('Thumbnails refreshed')
      } else {
        toast.error(
          "Couldn't fetch some thumbnails. Check your internet connection and try again.",
          { duration: ERROR_TOAST_MS }
        )
      }
    } catch (err) {
      reportFailure(err, { failed: "Couldn't refresh the thumbnails." })
    } finally {
      setRefreshing(false)
    }
  }

  useEffect(() => {
    void refreshCollections()
  }, [refreshCollections])

  const collection = useMemo(
    () => collections.find((c) => c.id === selectedCollectionId) ?? null,
    [collections, selectedCollectionId]
  )

  const [newName, setNewName] = useState('')
  // T-28: Rename used window's prompt, which Electron does not implement, so
  // the click threw in the renderer and nothing happened at all. The same
  // question, asked with the app's own dialog.
  const [renaming, setRenaming] = useState(false)

  async function onCreate(): Promise<void> {
    const name = newName.trim()
    if (!name) return
    try {
      await createCollection(name)
      setNewName('')
    } catch (err) {
      reportFailure(err, { failed: `Couldn't create "${name}".` })
    }
  }

  async function onRename(next: string): Promise<void> {
    setRenaming(false)
    if (!collection) return
    // Through the store, which is what makes a rename undoable like every
    // other board edit (T-58's history subscribes here, not to the IPC).
    try {
      await renameCollection(collection.id, next)
    } catch (err) {
      reportFailure(err, { failed: `Couldn't rename "${collection.name}".` })
    }
  }

  async function onDelete(): Promise<void> {
    if (!collection) return
    const ok = confirm(
      `Delete "${collection.name}" and all ${countOf(collection.items.length, 'item')}?`
    )
    if (!ok) return
    await deleteCollection(collection.id)
    // T-66: reversible since T-58, and the toast is the only place the user is
    // looking when it happens. The header's Undo button says the same thing,
    // but a board that just vanished is exactly when nobody is reading a
    // toolbar.
    toast.success('Deleted — press Ctrl+Z to undo')
  }

  return (
    <>
    <NameDialog
      open={renaming && collection !== null}
      title="Rename mood board"
      label="Board name"
      initialValue={collection?.name ?? ''}
      confirmLabel="Rename"
      onCancel={() => setRenaming(false)}
      onConfirm={(next) => void onRename(next)}
    />
    <div className="grid grid-cols-1 lg:grid-cols-[clamp(220px,16%,320px)_1fr] gap-4">
      <div className="card p-3 flex flex-col gap-3">
        <PanelHeader icon="star">Boards ({collections.length})</PanelHeader>
        <div className="flex gap-2">
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && onCreate()}
            aria-label="New mood board name"
            placeholder="New board name…"
            className="input flex-1 min-w-0 px-2 py-1 text-sm"
          />
          <button
            className="btn-ghost px-3 py-1 text-sm"
            onClick={onCreate}
            title="Create board"
            aria-label="Create board"
          >
            +
          </button>
        </div>
        <ul className="flex flex-col gap-1">
          {collections.map((c) => {
            const isSelected = c.id === selectedCollectionId
            return (
              <li
                key={c.id}
                onClick={() => selectCollection(c.id)}
                className={`flex items-center justify-between px-2 py-1.5 rounded cursor-pointer text-sm ${
                  isSelected
                    ? 'bg-accent/15 border border-accent'
                    : 'hover:bg-bg-hover border border-transparent'
                }`}
              >
                {/* The keyboard way in; its click reaches the li's handler. */}
                <button type="button" aria-pressed={isSelected} className="truncate flex-1 text-left">
                  {c.name}
                </button>
                <span className="text-xs text-ink-dim ml-2">{c.items.length}</span>
              </li>
            )
          })}
        </ul>
        {collections.length === 0 ? (
          <p className="text-xs text-ink-dim">
            Create a board, then save references from the Reference Search tab.
          </p>
        ) : null}
        {/* Round 17 B8: wire the previously-dead prune handler so users can
            reclaim disk after binging on references. T-29: it called the
            500 MB LRU trim, so under the budget the toast was a lie — the
            channel is `clearThumbs` now and empties the directory. T-110:
            the tiles it empties show a placeholder until they are refreshed,
            so pressing it costs a re-download, never a board. */}
        <button
          className="btn-ghost px-2 py-1 text-xs text-ink-dim hover:text-ink-base self-start mt-auto"
          onClick={async () => {
            await window.api.moodboard.clearThumbs()
            // Show the placeholders (and the refresh button) straight away.
            markMissing(
              collections.flatMap((c) => c.items.flatMap((i) => i.cachedThumbPath ?? []))
            )
            toast.success('Thumbnail cache cleared')
          }}
          title="Drop the on-disk thumbnail cache for mood boards"
        >
          Clear thumbnail cache
        </button>
      </div>

      <div className="card p-4 flex flex-col gap-3 min-w-0">
        {collection ? (
          <>
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-lg font-semibold truncate">{collection.name}</h3>
              <div className="flex gap-2 text-sm">
                {collection.items.some(isUncached) ? (
                  <button
                    className="btn-ghost px-3 py-1 disabled:opacity-50"
                    onClick={() => void onRefreshThumbs(collection.id)}
                    disabled={refreshing}
                    title="Download this board's missing thumbnails again"
                  >
                    {refreshing ? 'Refreshing…' : 'Refresh thumbnails'}
                  </button>
                ) : null}
                <button className="btn-ghost px-3 py-1" onClick={() => setRenaming(true)}>
                  Rename
                </button>
                <button
                  className="btn-ghost px-3 py-1 text-danger hover:text-danger-soft"
                  onClick={onDelete}
                >
                  Delete
                </button>
              </div>
            </div>
            {collection.items.length === 0 ? (
              <p className="text-sm text-ink-dim">
                Empty. Switch to Reference Search and click Save to add inspiration here.
              </p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                {collection.items.map((item) => {
                  return (
                    <div
                      key={item.id}
                      className="group relative aspect-square bg-bg-hover rounded-md overflow-hidden"
                    >
                      {isUncached(item) ? (
                        <div
                          role="img"
                          aria-label={`${item.title} (no thumbnail)`}
                          className="w-full h-full flex flex-col items-center justify-center gap-1 text-ink-dim text-xs"
                        >
                          <Icon name="image" size={24} />
                          No thumbnail
                        </div>
                      ) : (
                        <img
                          src={window.api.video.fileUrl(item.cachedThumbPath!)}
                          alt={item.title}
                          className="w-full h-full object-cover"
                          onError={() => markMissing([item.cachedThumbPath!])}
                        />
                      )}
                      <div className="absolute inset-0 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity bg-bg-base/60 flex flex-col items-center justify-center gap-2 p-2 text-center">
                        <span className="text-xs text-ink-base line-clamp-2">{item.title}</span>
                        <button
                          className="btn-ghost bg-bg-base px-3 py-1 text-xs"
                          onClick={() => void sendToCanvas(item)}
                        >
                          Add to canvas
                        </button>
                      </div>
                      <button
                        // T-71: the fill was a raw `rose-500` with the glyph
                        // left at inherited ink — 2.93:1, under AA, on the
                        // only hover state in the app that turns a token into
                        // a background under text. Dark-on-fill is how
                        // `.btn-primary` already answers this against accent;
                        // here it reads 7.20:1.
                        className="absolute top-1 right-1 bg-bg-base/80 hover:bg-danger-strong hover:text-bg-base text-xs rounded-full w-6 h-6 flex items-center justify-center"
                        onClick={() => removeFromCollection(collection.id, item.id)}
                        title="Remove"
                        aria-label="Remove item"
                      >
                        ✕
                      </button>
                    </div>
                  )
                })}
              </div>
            )}
            <p className="text-xs text-ink-dim mt-2">
              Hover an item and click Add to canvas to drop it as a 40%-opacity reference layer. It is a guide only: exports leave it out.
            </p>
          </>
        ) : (
          <p className="text-sm text-ink-dim">
            Create a mood board on the left to get started.
          </p>
        )}
      </div>
    </div>
    </>
  )
}
