export const HUB_PAGE_SIZE = 200
export const BANKRUPTCY_PAGE_SIZE = 100
export const PAGE_GROUP_SIZE = 10

export function paginationLinks(page: number, pages: number) {
    const first = Math.floor((page - 1) / PAGE_GROUP_SIZE) * PAGE_GROUP_SIZE + 1
    return {
        numbers: Array.from({ length: Math.min(PAGE_GROUP_SIZE, pages - first + 1) }, (_, i) => first + i),
        groups: Array.from({ length: Math.ceil(pages / PAGE_GROUP_SIZE) }, (_, i) => {
            const start = i * PAGE_GROUP_SIZE + 1
            return { start, end: Math.min(start + PAGE_GROUP_SIZE - 1, pages), current: start === first }
        }),
    }
}

export const pagePath = (base: string, page: number) => page === 1 ? base : `${base}${page}/`

export function pageNumbers(count: number, size: number): number[] {
    return Array.from({ length: Math.max(1, Math.ceil(count / size)) }, (_, i) => i + 1)
}

export function pageRows<T>(rows: T[], page: number, size: number): T[] {
    return rows.slice((page - 1) * size, page * size)
}
