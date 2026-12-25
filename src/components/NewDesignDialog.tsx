"use client";

import React, { useState, useEffect } from "react";
import { X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEditorStore } from "@/lib/store";
import { startNewDesign } from "@/lib/first-save";
import type { MeshCount } from "@/lib/yarn-calculator";
import { Modal } from "@/components/Modal";

// Built-in preset canvas sizes for common needlepoint projects
const BUILTIN_PRESETS = [
  { name: "Coaster", width: 4, height: 4, description: "Perfect for drink coasters" },
  { name: "Small Ornament", width: 5, height: 5, description: "Mini ornaments & keychains" },
  { name: "Ornament", width: 6, height: 6, description: "Standard tree ornaments" },
  { name: "Square (8\")", width: 8, height: 8, description: "Small pillows & decor" },
  { name: "Square (10\")", width: 10, height: 10, description: "Medium projects" },
  { name: "Pillow (12\")", width: 12, height: 12, description: "Standard throw pillow" },
  { name: "Pillow (14\")", width: 14, height: 14, description: "Large throw pillow" },
  { name: "Rectangle (9×12)", width: 9, height: 12, description: "Wall hangings" },
  { name: "Rectangle (12×16)", width: 12, height: 16, description: "Large wall art" },
  { name: "Belt (2×36)", width: 2, height: 36, description: "Needlepoint belts" },
];

interface CustomPreset {
  id: string;
  name: string;
  widthInches: number;
  heightInches: number;
  description: string | null;
}

interface NewDesignDialogProps {
  onClose: () => void;
  folderId?: string | null;
}

export default function NewDesignDialog({ onClose, folderId }: NewDesignDialogProps) {
  const router = useRouter();
  const { setDesignInfo, initializeGrid, reset } = useEditorStore();

  const [widthInches, setWidthInches] = useState(8);
  const [heightInches, setHeightInches] = useState(8);
  const [meshCount, setMeshCount] = useState<MeshCount>(18);
  const [designName, setDesignName] = useState("Untitled Design");
  const [showCustom, setShowCustom] = useState(false);

  // Custom presets from database
  const [customPresets, setCustomPresets] = useState<CustomPreset[]>([]);
  const [showAddPreset, setShowAddPreset] = useState(false);
  const [newPresetName, setNewPresetName] = useState("");
  const [savingPreset, setSavingPreset] = useState(false);

  // Edit preset state
  const [editingPresetId, setEditingPresetId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editWidth, setEditWidth] = useState("");
  const [editHeight, setEditHeight] = useState("");

  // Fetch custom presets on mount
  useEffect(() => {
    fetch("/api/canvas-presets")
      .then((res) => res.json())
      .then((data) => {
        if (Array.isArray(data)) {
          setCustomPresets(data);
        }
      })
      .catch((err) => console.error("Failed to load presets:", err));
  }, []);

  const handleSavePreset = async () => {
    if (!newPresetName.trim()) return;

    setSavingPreset(true);
    try {
      const response = await fetch("/api/canvas-presets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newPresetName,
          widthInches,
          heightInches,
          description: `${widthInches}" × ${heightInches}"`,
        }),
      });

      if (response.ok) {
        const preset = await response.json();
        setCustomPresets([...customPresets, preset]);
        setNewPresetName("");
        setShowAddPreset(false);
      }
    } catch (error) {
      console.error("Failed to save preset:", error);
    } finally {
      setSavingPreset(false);
    }
  };

  const handleDeletePreset = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await fetch(`/api/canvas-presets/${id}`, { method: "DELETE" });
      setCustomPresets(customPresets.filter((p) => p.id !== id));
    } catch (error) {
      console.error("Failed to delete preset:", error);
    }
  };

  const handleStartEdit = (preset: CustomPreset, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingPresetId(preset.id);
    setEditName(preset.name);
    setEditWidth(String(preset.widthInches));
    setEditHeight(String(preset.heightInches));
  };

  const handleCancelEdit = () => {
    setEditingPresetId(null);
    setEditName("");
    setEditWidth("");
    setEditHeight("");
  };

  const handleSaveEdit = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!editingPresetId || !editName.trim()) return;

    const width = parseFloat(editWidth) || 1;
    const height = parseFloat(editHeight) || 1;

    try {
      const response = await fetch(`/api/canvas-presets/${editingPresetId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: editName,
          widthInches: width,
          heightInches: height,
          description: `${width}" × ${height}"`,
        }),
      });

      if (response.ok) {
        const updated = await response.json();
        setCustomPresets(
          customPresets.map((p) => (p.id === editingPresetId ? updated : p))
        );
        handleCancelEdit();
      }
    } catch (error) {
      console.error("Failed to update preset:", error);
    }
  };

  const gridWidth = Math.round(widthInches * meshCount);
  const gridHeight = Math.round(heightInches * meshCount);

  const handleSelectPreset = (width: number, height: number) => {
    setWidthInches(width);
    setHeightInches(height);
    setShowCustom(false);
  };

  const handleCreate = () => {
    reset();
    startNewDesign();
    setDesignInfo({
      designId: null,
      designName,
      folderId: folderId || null,
      widthInches,
      heightInches,
      meshCount,
    });
    initializeGrid(gridWidth, gridHeight);
    router.push("/design/new");
  };

  return (
    <Modal onClose={onClose}>
      <div className="bg-white dark:bg-slate-800 rounded-xl p-6 w-full max-w-lg shadow-xl max-h-[90vh] overflow-auto">
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-xl font-semibold text-slate-900 dark:text-white">New Design</h2>
          <button
            onClick={onClose}
            className="p-1 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
          >
            <X className="w-5 h-5" aria-label="Close" />
          </button>
        </div>

        {/* Design name */}
        <div className="mb-6">
          <label className="block text-sm text-slate-500 dark:text-slate-400 mb-2">Design Name</label>
          <input aria-label="Design Name"
            type="text"
            value={designName}
            onChange={(e) => setDesignName(e.target.value)}
            className="w-full px-4 py-2 bg-slate-100 dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-lg text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-rose-800"
            placeholder="Enter design name..."
          />
        </div>

        {/* Mesh count selector */}
        <div className="mb-6">
          <label className="block text-sm text-slate-500 dark:text-slate-400 mb-2">Mesh Count</label>
          <div className="flex gap-2">
            {([13, 14, 18] as const).map((m) => (
              <button
                key={m}
                onClick={() => setMeshCount(m)}
                className={`flex-1 py-2 rounded-lg text-sm font-medium transition-colors ${
                  meshCount === m
                    ? m === 13 ? "bg-purple-700 text-white" : "bg-slate-900 text-white dark:bg-white dark:text-slate-900"
                    : "bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-600 border border-slate-300 dark:border-slate-600"
                }`}
              >
                <div>{m} count</div>
                <div className="text-[10px] opacity-75 mt-0.5">{m === 13 ? "Embroidery floss" : "Size 5 thread"}</div>
              </button>
            ))}
          </div>
        </div>

        {/* Preset sizes */}
        <div className="mb-6">
          <label className="block text-sm text-slate-500 dark:text-slate-400 mb-3">Choose a Size</label>
          <div className="grid grid-cols-2 gap-2">
            {BUILTIN_PRESETS.map((preset) => (
              <button
                key={preset.name}
                onClick={() => handleSelectPreset(preset.width, preset.height)}
                className={`p-3 text-left rounded-lg border transition-colors ${
                  widthInches === preset.width && heightInches === preset.height && !showCustom
                    ? "bg-slate-100 dark:bg-slate-700 border-slate-900 dark:border-white"
                    : "bg-slate-100 dark:bg-slate-700 border-slate-300 dark:border-slate-600 hover:border-slate-400 dark:hover:border-slate-500"
                }`}
              >
                <p className={`font-medium ${
                  widthInches === preset.width && heightInches === preset.height && !showCustom
                    ? "text-slate-900 dark:text-white"
                    : "text-slate-900 dark:text-white"
                }`}>
                  {preset.name}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">{preset.width}" × {preset.height}"</p>
              </button>
            ))}
            <button
              onClick={() => setShowCustom(true)}
              className={`p-3 text-left rounded-lg border transition-colors ${
                showCustom
                  ? "bg-slate-100 dark:bg-slate-700 border-slate-900 dark:border-white"
                  : "bg-slate-100 dark:bg-slate-700 border-slate-300 dark:border-slate-600 hover:border-slate-400 dark:hover:border-slate-500"
              }`}
            >
              <p className={`font-medium ${showCustom ? "text-slate-900 dark:text-white" : "text-slate-900 dark:text-white"}`}>
                Custom Size
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">Enter dimensions</p>
            </button>
          </div>
        </div>

        {/* Custom saved presets */}
        {customPresets.length > 0 && (
          <div className="mb-6">
            <label className="block text-sm text-slate-500 dark:text-slate-400 mb-3">Your Saved Sizes</label>
            <div className="grid grid-cols-2 gap-2">
              {customPresets.map((preset) =>
                editingPresetId === preset.id ? (
                  <div
                    key={preset.id}
                    className="p-3 rounded-lg border bg-slate-100 dark:bg-slate-700 border-rose-800 col-span-2"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="space-y-2">
                      <input
                        type="text"
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        placeholder="Preset name"
                        className="w-full px-2 py-1.5 bg-white dark:bg-slate-600 border border-slate-300 dark:border-slate-500 rounded text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-1 focus:ring-rose-800"
                        autoFocus
                      />
                      <div className="flex gap-2">
                        <div className="flex-1">
                          <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Width</label>
                          <input aria-label="Width"
                            type="number"
                            min="1"
                            max="36"
                            step="0.5"
                            value={editWidth}
                            onChange={(e) => setEditWidth(e.target.value)}
                            className="w-full px-2 py-1.5 bg-white dark:bg-slate-600 border border-slate-300 dark:border-slate-500 rounded text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-1 focus:ring-rose-800"
                          />
                        </div>
                        <div className="flex-1">
                          <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Height</label>
                          <input aria-label="Height"
                            type="number"
                            min="1"
                            max="36"
                            step="0.5"
                            value={editHeight}
                            onChange={(e) => setEditHeight(e.target.value)}
                            className="w-full px-2 py-1.5 bg-white dark:bg-slate-600 border border-slate-300 dark:border-slate-500 rounded text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-1 focus:ring-rose-800"
                          />
                        </div>
                      </div>
                      <div className="flex gap-2 pt-1">
                        <button
                          onClick={handleSaveEdit}
                          className="flex-1 px-2 py-1.5 bg-rose-900 text-white rounded text-sm hover:bg-rose-950"
                        >
                          Save
                        </button>
                        <button
                          onClick={handleCancelEdit}
                          className="flex-1 px-2 py-1.5 bg-slate-200 dark:bg-slate-600 text-slate-600 dark:text-slate-300 rounded text-sm hover:bg-slate-300 dark:hover:bg-slate-500"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <button
                    key={preset.id}
                    onClick={() => handleSelectPreset(preset.widthInches, preset.heightInches)}
                    className={`p-3 text-left rounded-lg border transition-colors relative group ${
                      widthInches === preset.widthInches && heightInches === preset.heightInches && !showCustom
                        ? "bg-slate-100 dark:bg-slate-700 border-slate-900 dark:border-white"
                        : "bg-slate-100 dark:bg-slate-700 border-slate-300 dark:border-slate-600 hover:border-slate-400 dark:hover:border-slate-500"
                    }`}
                  >
                    <p className={`font-medium pr-12 ${
                      widthInches === preset.widthInches && heightInches === preset.heightInches && !showCustom
                        ? "text-slate-900 dark:text-white"
                        : "text-slate-900 dark:text-white"
                    }`}>
                      {preset.name}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">{preset.widthInches}" × {preset.heightInches}"</p>
                    <div className="absolute top-1 right-1 flex gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                      <button
                        onClick={(e) => handleStartEdit(preset, e)}
                        className="p-1 text-slate-500 dark:text-slate-400 hover:text-rose-400"
                        title="Edit preset"
                      >
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                        </svg>
                      </button>
                      <button
                        onClick={(e) => handleDeletePreset(preset.id, e)}
                        className="p-1 text-slate-500 dark:text-slate-400 hover:text-red-400"
                        title="Delete preset"
                      aria-label="Close"
                      >
                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                        </svg>
                      </button>
                    </div>
                  </button>
                )
              )}
            </div>
          </div>
        )}

        {/* Custom size inputs */}
        {showCustom && (
          <div className="mb-6 p-4 bg-slate-100 dark:bg-slate-700/50 rounded-lg space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Width (inches)</label>
                <input aria-label="Width (inches)"
                  type="number"
                  min="1"
                  max="36"
                  step="0.5"
                  value={widthInches}
                  onChange={(e) => setWidthInches(Number(e.target.value))}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-lg text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-rose-800"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500 dark:text-slate-400 mb-1">Height (inches)</label>
                <input aria-label="Height (inches)"
                  type="number"
                  min="1"
                  max="36"
                  step="0.5"
                  value={heightInches}
                  onChange={(e) => setHeightInches(Number(e.target.value))}
                  className="w-full px-3 py-2 bg-white dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-lg text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-rose-800"
                />
              </div>
            </div>

            {/* Save as preset */}
            {!showAddPreset ? (
              <button
                onClick={() => setShowAddPreset(true)}
                className="text-sm text-rose-400 hover:text-rose-300 flex items-center gap-1"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                </svg>
                Save as preset
              </button>
            ) : (
              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="Preset name (e.g., Medium Size)"
                  value={newPresetName}
                  onChange={(e) => setNewPresetName(e.target.value)}
                  className="flex-1 px-3 py-2 bg-white dark:bg-slate-700 border border-slate-300 dark:border-slate-600 rounded-lg text-slate-900 dark:text-white text-sm focus:outline-none focus:ring-2 focus:ring-rose-800"
                  autoFocus
                />
                <button
                  onClick={handleSavePreset}
                  disabled={!newPresetName.trim() || savingPreset}
                  className="px-3 py-2 bg-rose-900 text-white rounded-lg hover:bg-rose-950 disabled:opacity-50 text-sm"
                >
                  {savingPreset ? "..." : "Save"}
                </button>
                <button
                  onClick={() => {
                    setShowAddPreset(false);
                    setNewPresetName("");
                  }}
                  className="px-3 py-2 bg-slate-200 dark:bg-slate-600 text-slate-600 dark:text-slate-300 rounded-lg hover:bg-slate-300 dark:hover:bg-slate-500 text-sm"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        )}

        {/* Preview info */}
        <div className="mb-6 p-3 bg-rose-50 dark:bg-rose-900/20 border border-rose-200 dark:border-rose-800/30 rounded-lg">
          <p className="text-sm text-rose-700 dark:text-rose-300">
            Canvas: <span className="text-slate-900 dark:text-white font-medium">{widthInches}" × {heightInches}"</span> at {meshCount} mesh
          </p>
          <p className="text-sm text-rose-700 dark:text-rose-300">
            Grid: <span className="text-slate-900 dark:text-white font-medium">{gridWidth} × {gridHeight}</span> stitches
          </p>
        </div>

        {/* Actions */}
        <div className="flex gap-3">
          <button
            onClick={onClose}
            className="flex-1 py-2.5 px-4 bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300 rounded-lg hover:bg-slate-300 dark:hover:bg-slate-600"
          >
            Cancel
          </button>
          <button
            onClick={handleCreate}
            className="flex-1 py-2.5 px-4 bg-rose-900 text-white rounded-lg hover:bg-rose-950 font-medium"
          >
            Create Design
          </button>
        </div>
      </div>
    </Modal>
  );
}
