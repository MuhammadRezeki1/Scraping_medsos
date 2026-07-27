# Shared Components

## Purpose

Shared Components merupakan kumpulan komponen UI yang digunakan bersama oleh seluruh modul SIOS.

Seluruh komponen harus bersifat reusable, konsisten, accessible, responsive, dan mengikuti Design System.

Komponen dibangun menggunakan:

- shadcn/ui
- Tailwind CSS v4
- Radix UI
- Lucide Icons

---

# Component Categories

## 1. Layout

| Component | Purpose |
|------------|----------|
| AppShell | Layout utama aplikasi |
| PageHeader | Header halaman |
| PageContainer | Container halaman |
| Section | Pengelompokan konten |
| SplitLayout | Layout dua kolom |
| Sidebar | Navigasi |
| Breadcrumb | Navigasi lokasi |
| Tabs | Navigasi konten |
| Accordion | Expand/Collapse |
| Resizable Panel | Workspace |

---

## 2. Navigation

| Component | Purpose |
|------------|----------|
| Sidebar Menu | Menu utama |
| Top Navigation | Header Navigation |
| Command Palette | Global Search |
| Pagination | Navigasi Table |
| Stepper | Wizard |
| Context Menu | Klik kanan |
| Dropdown Menu | Action Menu |

---

## 3. Data Display

| Component | Purpose |
|------------|----------|
| Data Table | TanStack Table |
| Data Grid | Card Grid |
| Card | Summary |
| KPI Card | Dashboard Metric |
| Badge | Status |
| Timeline | Activity |
| Tree View | Hierarki |
| JSON Viewer | JSON Response |
| Code Block | Script |
| Log Viewer | Streaming Log |

---

## 4. Charts

| Component | Purpose |
|------------|----------|
| Line Chart | Trend |
| Bar Chart | Comparison |
| Area Chart | Volume |
| Pie Chart | Distribution |
| Donut Chart | Percentage |
| Heatmap | Density |
| Gauge | Health |
| Sparkline | KPI |

---

## 5. Forms

| Component | Purpose |
|------------|----------|
| Form | Wrapper |
| Input | Text |
| Textarea | Long Text |
| Number Input | Numeric |
| Select | Dropdown |
| Multi Select | Multiple Choice |
| Combobox | Searchable Select |
| Checkbox | Boolean |
| Radio Group | Option |
| Switch | Toggle |
| Date Picker | Date |
| Time Picker | Time |
| File Upload | Upload |
| Tag Input | Tags |
| Code Editor | Script |

---

## 6. Feedback

| Component | Purpose |
|------------|----------|
| Alert | Information |
| Toast | Notification |
| Dialog | Confirmation |
| Drawer | Mobile Panel |
| Sheet | Side Panel |
| Tooltip | Hint |
| Popover | Floating Content |
| Progress | Loading |
| Spinner | Loading |
| Skeleton | Placeholder |

---

## 7. Search & Filter

| Component | Purpose |
|------------|----------|
| Search Box | Keyword Search |
| Filter Bar | Filtering |
| Filter Chip | Active Filter |
| Sort Menu | Sorting |
| Date Range | Time Filter |

---

## 8. Status

| Component | Purpose |
|------------|----------|
| Status Badge | Runtime Status |
| Health Badge | Health |
| Severity Badge | Alert |
| Progress Badge | Progress |

---

## 9. Actions

| Component | Purpose |
|------------|----------|
| Action Menu | Row Action |
| Bulk Action Bar | Bulk Operation |
| Copy Button | Clipboard |
| Refresh Button | Reload |
| Export Button | Export |
| Import Button | Import |

---

## 10. Empty States

Semua halaman menyediakan.

- Empty Data
- Empty Search
- Empty Filter
- No Permission
- Offline
- Error

---

# Shared Table Standard

Seluruh Data Table menggunakan.

- TanStack Table
- Server Pagination
- Server Sorting
- Server Filtering
- Virtual Scroll
- Column Visibility
- Row Selection
- Bulk Action
- Sticky Header

---

# Shared Form Standard

Seluruh Form menggunakan.

- React Hook Form
- Zod Validation

Mendukung.

- Validation
- Loading
- Error Message
- Helper Text
- Required Indicator

---

# Shared Dialog Standard

Dialog mendukung.

- Confirmation
- Warning
- Delete
- Success
- Error
- Form Dialog

---

# Shared Loading Standard

Loading menggunakan.

- Skeleton
- Spinner
- Progress Bar

Tidak menggunakan loading kosong.

---

# Shared Error Standard

Menampilkan.

- Error Icon
- Title
- Description
- Retry Button

---

# Shared Permission

Komponen mendukung.

- Hidden
- Disabled
- Read Only

berdasarkan Permission User.

---

# Accessibility

Seluruh Shared Components memenuhi.

- WCAG AA
- Keyboard Navigation
- Focus Indicator
- Screen Reader
- High Contrast
- Reduced Motion

---

# Naming Convention

```text
components/

layout/
navigation/
table/
charts/
forms/
feedback/
search/
status/
common/
```

---

# Module Summary

Shared Components menjadi fondasi seluruh antarmuka SIOS agar konsisten, reusable, mudah dipelihara, dan mempercepat pengembangan fitur baru.

---

# End of Shared Components