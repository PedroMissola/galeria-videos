import React, { useState } from 'react';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Sliders } from 'lucide-react';

interface PaginationProps {
  currentPage: number;
  totalItems: number;
  itemsPerPage: number;
  onPageChange: (page: number) => void;
  onItemsPerPageChange: (items: number) => void;
  itemLabel?: string;
}

export const Pagination: React.FC<PaginationProps> = ({
  currentPage,
  totalItems,
  itemsPerPage,
  onPageChange,
  onItemsPerPageChange,
  itemLabel = 'vídeos',
}) => {
  const [isEditingCustom, setIsEditingCustom] = useState(false);
  const [customValue, setCustomValue] = useState(String(itemsPerPage));

  const totalPages = Math.max(1, Math.ceil(totalItems / itemsPerPage));

  if (totalItems === 0) return null;

  const startItem = (currentPage - 1) * itemsPerPage + 1;
  const endItem = Math.min(currentPage * itemsPerPage, totalItems);

  // Generate page numbers with ellipsis
  const getPageNumbers = () => {
    const pages: (number | string)[] = [];
    const maxVisible = 5;

    if (totalPages <= maxVisible + 2) {
      for (let i = 1; i <= totalPages; i++) pages.push(i);
    } else {
      pages.push(1);
      if (currentPage > 3) pages.push('...');

      const start = Math.max(2, currentPage - 1);
      const end = Math.min(totalPages - 1, currentPage + 1);

      for (let i = start; i <= end; i++) {
        pages.push(i);
      }

      if (currentPage < totalPages - 2) pages.push('...');
      pages.push(totalPages);
    }

    return pages;
  };

  const pages = getPageNumbers();

  const handleCustomSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseInt(customValue, 10);
    if (!isNaN(parsed) && parsed >= 4 && parsed <= 100) {
      onItemsPerPageChange(parsed);
      setIsEditingCustom(false);
    }
  };

  return (
    <div className="flex flex-col md:flex-row items-center justify-between gap-4 py-6 border-t border-zinc-800/80 text-xs text-zinc-400">
      {/* Summary Info & Items per Page selector (up to 100) */}
      <div className="flex flex-wrap items-center gap-3">
        <span>
          Mostrando <strong className="text-zinc-200">{startItem}–{endItem}</strong> de{' '}
          <strong className="text-zinc-200">{totalItems}</strong> {itemLabel}
        </span>

        <div className="flex items-center gap-2 pl-3 border-l border-zinc-800">
          <span className="text-zinc-500 hidden sm:inline">Exibir na grade:</span>

          {!isEditingCustom ? (
            <div className="flex items-center gap-1.5">
              <select
                value={[12, 20, 36, 50, 75, 100].includes(itemsPerPage) ? itemsPerPage : 'custom'}
                onChange={(e) => {
                  if (e.target.value === 'custom') {
                    setIsEditingCustom(true);
                  } else {
                    onItemsPerPageChange(Number(e.target.value));
                  }
                }}
                className="cursor-pointer bg-zinc-900 border border-zinc-800 rounded-lg px-2.5 py-1 text-zinc-200 text-xs focus:outline-none focus:border-blue-500"
              >
                <option value={12}>12 itens</option>
                <option value={20}>20 itens (padrão)</option>
                <option value={36}>36 itens</option>
                <option value={50}>50 itens</option>
                <option value={75}>75 itens</option>
                <option value={100}>100 itens</option>
                {![12, 20, 36, 50, 75, 100].includes(itemsPerPage) && (
                  <option value="custom">{itemsPerPage} itens (personalizado)</option>
                )}
              </select>

              <button
                onClick={() => setIsEditingCustom(true)}
                title="Digitar número exato (até 100)"
                className="cursor-pointer p-1 rounded-md text-zinc-500 hover:text-zinc-300 hover:bg-zinc-850"
              >
                <Sliders className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <form onSubmit={handleCustomSubmit} className="flex items-center gap-1.5">
              <input
                type="number"
                min={4}
                max={100}
                value={customValue}
                onChange={(e) => setCustomValue(e.target.value)}
                className="w-16 px-2 py-0.5 rounded-lg bg-zinc-900 border border-blue-500 text-zinc-100 text-xs font-mono focus:outline-none"
                autoFocus
              />
              <span className="text-[11px] text-zinc-500">/ pág (máx 100)</span>
              <button
                type="submit"
                className="cursor-pointer px-2 py-0.5 rounded-md bg-blue-600 text-white text-[11px] font-medium"
              >
                Salvar
              </button>
              <button
                type="button"
                onClick={() => setIsEditingCustom(false)}
                className="cursor-pointer text-zinc-500 hover:text-zinc-300 text-[11px] px-1"
              >
                Cancelar
              </button>
            </form>
          )}
        </div>
      </div>

      {/* Navigation Buttons */}
      <div className="flex items-center gap-1.5">
        {/* First page button */}
        <button
          onClick={() => onPageChange(1)}
          disabled={currentPage === 1}
          title="Primeira página"
          className="cursor-pointer p-1.5 rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-zinc-300 disabled:opacity-40 disabled:pointer-events-none transition-colors"
        >
          <ChevronsLeft className="w-4 h-4" />
        </button>

        {/* Previous page button */}
        <button
          onClick={() => onPageChange(currentPage - 1)}
          disabled={currentPage === 1}
          className="cursor-pointer inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-zinc-200 font-medium disabled:opacity-40 disabled:pointer-events-none transition-colors"
        >
          <ChevronLeft className="w-4 h-4" />
          <span className="hidden sm:inline">Anterior</span>
        </button>

        {/* Page numbers */}
        <div className="flex items-center gap-1">
          {pages.map((p, idx) => {
            if (p === '...') {
              return (
                <span key={`ellipsis-${idx}`} className="px-2 text-zinc-600">
                  ...
                </span>
              );
            }

            const pageNum = p as number;
            const isActive = pageNum === currentPage;

            return (
              <button
                key={`page-${pageNum}`}
                onClick={() => onPageChange(pageNum)}
                className={`cursor-pointer min-w-[32px] h-8 px-2 rounded-lg text-xs font-mono font-medium transition-colors ${
                  isActive
                    ? 'bg-blue-600 text-white font-bold shadow-md shadow-blue-600/30'
                    : 'bg-zinc-900/80 hover:bg-zinc-850 border border-zinc-800 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {pageNum}
              </button>
            );
          })}
        </div>

        {/* Next page button */}
        <button
          onClick={() => onPageChange(currentPage + 1)}
          disabled={currentPage >= totalPages}
          className="cursor-pointer inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-zinc-200 font-medium disabled:opacity-40 disabled:pointer-events-none transition-colors"
        >
          <span className="hidden sm:inline">Próximo</span>
          <ChevronRight className="w-4 h-4" />
        </button>

        {/* Last page button */}
        <button
          onClick={() => onPageChange(totalPages)}
          disabled={currentPage >= totalPages}
          title="Última página"
          className="cursor-pointer p-1.5 rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-zinc-300 disabled:opacity-40 disabled:pointer-events-none transition-colors"
        >
          <ChevronsRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
