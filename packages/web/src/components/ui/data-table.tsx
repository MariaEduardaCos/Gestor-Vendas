import { useState, type ReactNode } from 'react';
import {
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState
} from '@tanstack/react-table';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { cn } from '../../lib/utils';

export interface DataTableProps<TData> {
  data: TData[];
  columns: ColumnDef<TData, unknown>[];
  initialSorting?: SortingState;
  onRowClick?: (row: TData) => void;
  renderMobileCard: (row: TData) => ReactNode;
  getRowId?: (row: TData) => string;
}

export function DataTable<TData>({
  data,
  columns,
  initialSorting = [],
  onRowClick,
  renderMobileCard,
  getRowId
}: DataTableProps<TData>) {
  const [sorting, setSorting] = useState<SortingState>(initialSorting);

  const table = useReactTable({
    data,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getRowId
  });

  return (
    <>
      <div className="hidden md:block overflow-x-auto">
        <table className="w-full text-body-md border-collapse">
          <thead>
            {table.getHeaderGroups().map((headerGroup) => (
              <tr
                key={headerGroup.id}
                className="border-b border-border-hairline bg-surface-base/70 text-meta text-ink-secondary"
              >
                {headerGroup.headers.map((header) => {
                  const canSort = header.column.getCanSort();
                  const sorted = header.column.getIsSorted();
                  const alignRight = (header.column.columnDef.meta as { align?: string } | undefined)?.align === 'right';
                  return (
                    <th
                      key={header.id}
                      className={cn(
                        'px-4 py-1.5 font-semibold select-none',
                        alignRight ? 'text-right' : 'text-left'
                      )}
                    >
                      {header.isPlaceholder ? null : canSort ? (
                        <button
                          type="button"
                          onClick={header.column.getToggleSortingHandler()}
                          className={cn(
                            'inline-flex items-center gap-1.5 min-h-[36px] py-1.5 hover:text-ink-primary transition-colors',
                            alignRight && 'flex-row-reverse'
                          )}
                        >
                          {flexRender(header.column.columnDef.header, header.getContext())}
                          {sorted === 'asc' ? (
                            <ArrowUp className="h-3.5 w-3.5 text-brand-primary" />
                          ) : sorted === 'desc' ? (
                            <ArrowDown className="h-3.5 w-3.5 text-brand-primary" />
                          ) : (
                            <ArrowUpDown className="h-3.5 w-3.5 opacity-45" />
                          )}
                        </button>
                      ) : (
                        flexRender(header.column.columnDef.header, header.getContext())
                      )}
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody className="divide-y divide-border-hairline">
            {table.getRowModel().rows.map((row) => (
              <tr
                key={row.id}
                onClick={onRowClick ? () => onRowClick(row.original) : undefined}
                className={cn(
                  'transition-colors',
                  onRowClick && 'cursor-pointer hover:bg-surface-sunken/70'
                )}
              >
                {row.getVisibleCells().map((cell) => {
                  const alignRight = (cell.column.columnDef.meta as { align?: string } | undefined)?.align === 'right';
                  return (
                    <td
                      key={cell.id}
                      className={cn(
                        'px-4 py-3.5 align-middle',
                        alignRight && 'text-right tabular-nums'
                      )}
                    >
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ul className="md:hidden divide-y divide-border-hairline">
        {table.getRowModel().rows.map((row) => (
          <li key={row.id}>
            <div
              role={onRowClick ? 'button' : undefined}
              tabIndex={onRowClick ? 0 : undefined}
              onClick={onRowClick ? () => onRowClick(row.original) : undefined}
              onKeyDown={
                onRowClick
                  ? (e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onRowClick(row.original);
                      }
                    }
                  : undefined
              }
              className={cn('p-4', onRowClick && 'active:bg-surface-sunken')}
            >
              {renderMobileCard(row.original)}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
