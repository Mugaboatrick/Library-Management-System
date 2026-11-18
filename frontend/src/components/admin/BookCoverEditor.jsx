import React, { useEffect, useRef, useState } from 'react';
import { publicUrl } from '../../services';
import { notifications as toast } from '../../utils/notifications';
import { BookOpen, Save, Upload } from 'lucide-react';

// Cover editor shared by hard-copy books and e-books, so both book types get
// exactly the same experience: show the current cover (or a placeholder),
// preview a chosen image before anything is saved, then replace or remove it.
//
// The component owns only the file/preview/busy state. Saving is the parent's
// job via onUpload/onRemove, which keeps the API call in the page that owns
// the record while the UI stays identical everywhere.
const COVER_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
const COVER_MAX_BYTES = 5 * 1024 * 1024;
const MB = (bytes) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

const BookCoverEditor = ({
  coverImage,
  onUpload,
  onRemove,
  itemLabel = 'Book',
  hint = 'The cover shows on book cards, book details, search results and the public Welcome catalog.'
}) => {
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState('');
  const [busy, setBusy] = useState(false);
  const inputRef = useRef(null);

  // Release the previous object URL whenever the preview changes, otherwise
  // every picked file stays pinned in memory for the life of the page.
  useEffect(() => {
    if (!preview) return undefined;
    return () => URL.revokeObjectURL(preview);
  }, [preview]);

  const clearSelection = () => {
    setFile(null);
    setPreview('');
    if (inputRef.current) inputRef.current.value = '';
  };

  // Validate before uploading: the server enforces the same rules, but
  // catching a renamed .exe or a 12 MB scan here explains the problem at once.
  const onPicked = (e) => {
    const picked = e.target.files?.[0];
    if (!picked) return;
    if (!COVER_TYPES.includes(picked.type)) {
      toast.error('Cover must be an image file (JPG, PNG, GIF or WebP).');
      clearSelection();
      return;
    }
    if (picked.size > COVER_MAX_BYTES) {
      toast.error(`Cover image is too large (${MB(picked.size)}). The maximum is 5 MB.`);
      clearSelection();
      return;
    }
    setFile(picked);
    setPreview(URL.createObjectURL(picked));
  };

  const save = async () => {
    if (!file || busy) return;
    setBusy(true);
    try {
      const message = await onUpload(file);
      clearSelection();
      toast.success(message || `${itemLabel} cover updated`);
    } catch (err) {
      toast.error(err.response?.data?.message || `Failed to upload the ${itemLabel.toLowerCase()} cover`);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!coverImage || busy) return;
    setBusy(true);
    try {
      const message = await onRemove();
      clearSelection();
      toast.success(message || `${itemLabel} cover removed`);
    } catch (err) {
      toast.error(err.response?.data?.message || `Failed to remove the ${itemLabel.toLowerCase()} cover`);
    } finally {
      setBusy(false);
    }
  };

  const shown = preview || coverImage;
  // A stored cover whose file has gone missing must not leave a broken image in
  // the form — fall back to the same placeholder used when there is no cover.
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [coverImage, preview]);

  return (
    <div className="rounded-xl border border-gray-200 bg-gray-50/60 p-3">
      <div className="flex flex-col sm:flex-row gap-4">
        {/* Current cover, the chosen preview, or a placeholder when there is none */}
        <div className="w-24 h-32 shrink-0 rounded-lg border border-gray-200 bg-white overflow-hidden flex items-center justify-center">
          {shown && !failed ? (
            <img
              src={preview || publicUrl(shown)}
              alt="Book cover"
              className="h-full w-full object-contain"
              onError={() => setFailed(true)}
            />
          ) : (
            <BookOpen className="h-8 w-8 text-gray-300" strokeWidth={1.9} aria-hidden="true" />
          )}
        </div>

        <div className="min-w-0 flex-1">
          <label className="block text-xs font-semibold text-gray-700">{itemLabel} Cover</label>
          <p className="text-xs text-gray-500 mt-0.5 mb-2">
            JPG, PNG, GIF or WebP — up to 5&nbsp;MB. {hint}
          </p>

          <input
            ref={inputRef}
            type="file"
            accept="image/jpeg,image/png,image/gif,image/webp"
            onChange={onPicked}
            className="hidden"
            data-testid="cover-input"
          />

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              disabled={busy}
              className="px-3.5 py-2 rounded-lg bg-[#8DC640] hover:bg-[#7ab332] text-white text-xs font-semibold transition disabled:opacity-60"
            >
              <Upload className="mr-1.5 inline h-4 w-4" strokeWidth={1.9} aria-hidden="true" />
              {coverImage ? 'Change Book Cover' : 'Upload Book Cover'}
            </button>

            {file && (
              <>
                <button
                  type="button"
                  onClick={save}
                  disabled={busy}
                  className="px-3.5 py-2 rounded-lg bg-[#3f6115] hover:bg-[#2c430e] text-white text-xs font-semibold transition disabled:opacity-60"
                >
                  {busy ? 'Saving…' : <><Save className="mr-1.5 inline h-4 w-4" strokeWidth={1.9} aria-hidden="true" />Save Cover</>}
                </button>
                <button
                  type="button"
                  onClick={clearSelection}
                  disabled={busy}
                  className="px-3.5 py-2 rounded-lg border border-gray-300 text-gray-600 text-xs font-semibold hover:bg-gray-50 transition disabled:opacity-60"
                >
                  Cancel
                </button>
              </>
            )}

            {coverImage && !file && (
              <button
                type="button"
                onClick={remove}
                disabled={busy}
                className="px-3.5 py-2 rounded-lg border border-red-200 text-red-600 text-xs font-semibold hover:bg-red-50 transition disabled:opacity-60"
              >
                {busy ? 'Removing…' : 'Remove Cover'}
              </button>
            )}
          </div>

          {file && (
            <p className="mt-2 text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-md px-2 py-1.5">
              Preview of <strong>{file.name}</strong> ({MB(file.size)}) — click “Save Cover” to apply it.
              Nothing else on this record changes.
            </p>
          )}
        </div>
      </div>
    </div>
  );
};

export default BookCoverEditor;