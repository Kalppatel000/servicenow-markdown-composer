# ServiceNow Markdown Composer

A Chrome extension that adds a powerful markdown editor to ServiceNow comment fields, allowing you to write formatted comments with live preview.

## Features

- **Markdown Editor**: Write markdown with syntax highlighting using CodeMirror 6
- **Live Preview**: See your formatted content in real-time
- **GitHub-Flavored Markdown**: Full support for tables, code blocks, task lists, and more
- **Image Attachments**: Upload and resize images directly in ServiceNow
  - Drag & drop or click to upload (PNG, JPG, GIF, WebP up to 10MB)
  - Images stored in ServiceNow's `sys_attachment` table
  - **Gmail-like Resize Interface**:
    - Hover over images to show resize controls
    - Drag corner handle to resize proportionally (maintains aspect ratio)
    - Quick preset buttons: Small (300px), Medium (600px), Fit Width, Reset
    - Width dimensions automatically saved in markdown
  - Live preview with resizable images
  - Automatic CSRF token detection for secure uploads
- **Formatting Toolbar**: Quick access to:
  - Text formatting: Bold, Italic, Underline, Strikethrough, Highlight
  - Headings: H1, H2, H3
  - Lists: Unordered and Ordered
  - Links and Images
  - Code: Inline code and code blocks
  - Blockquotes, Tables, Horizontal rules
  - Find and Replace
  - Clear Format (removes all markdown formatting)
- **Keyboard Shortcuts**:
  - `Ctrl+B` - Bold
  - `Ctrl+I` - Italic
  - `Ctrl+U` - Underline
  - `Ctrl+Shift+H` - Highlight
  - `Ctrl+K` - Insert link
  - `Ctrl+F` - Find and Replace
  - `Ctrl+Enter` - Insert into ServiceNow
  - `Escape` - Close composer
- **Auto-save Drafts**: Automatically saves your work every 5 seconds
- **Copy to Clipboard**: Copy formatted content for use elsewhere
- **ServiceNow Integration**: Inserts content wrapped in `[code][/code]` tags for proper formatting
- **Smart Toggle Support**: Bold, Italic, Underline, Highlight, and Code blocks can be toggled on/off by selecting already-formatted text

## Installation

### Prebuilt (no build needed)

The production build is committed in [`dist/`](dist/), so the extension can be loaded straight from a clone:

1. Clone this repository:
   ```bash
   git clone https://github.com/Kalppatel000/servicenow-markdown-composer.git
   cd servicenow-markdown-composer
   ```

2. Load in Chrome:
   - Open Chrome and go to `chrome://extensions/`
   - Enable "Developer mode"
   - Click "Load unpacked"
   - Select the `dist` folder

### From Source

To rebuild `dist/` from the TypeScript sources (for example to review or verify the build):

1. Install dependencies from the lockfile:
   ```bash
   npm ci
   ```

2. Build the extension:
   ```bash
   npm run build
   ```

3. Load the freshly built `dist` folder in Chrome as described above.

## Usage

1. Navigate to a ServiceNow case or incident page with comment fields
2. Wait for the page to fully load (the extension will retry for up to 60 seconds)
3. Click the **"✍ Markdown Composer"** button that appears above the "Additional comments (CUSTOMER VISIBLE)" field
4. Write your markdown in the editor (left pane)
5. **Upload and resize images** (optional):
   - Click the 🖼️ Image button in the toolbar
   - Select an image file (PNG, JPG, GIF, or WebP up to 10MB)
   - The image uploads to ServiceNow and appears in the preview
   - **Resize the image**:
     - Hover over the image to show resize controls
     - Drag the blue corner handle to resize proportionally
     - Or click preset size buttons: S (Small), M (Medium), ↔ (Fit Width), ⟲ (Reset)
   - Image reference is inserted as `<img src="attachment:sys_id" alt="filename" width="300">`
   - Width dimensions persist when inserted into ServiceNow
6. Preview your formatted content (right pane)
7. Click **"Insert into ServiceNow"** to add the formatted content to the comment field

## Tech Stack

- **TypeScript** - Type-safe development
- **Webpack 5** - Module bundling
- **Chrome Extension Manifest V3** - Latest extension API with background service workers
- **CodeMirror 6** - Advanced code editor
- **Showdown.js** - Markdown to HTML conversion with custom extensions
- **Shadow DOM** - Style isolation from ServiceNow
- **ServiceNow REST API** - File upload integration
- **Chrome Storage API** - Draft and attachment metadata persistence

## Project Structure

```
servicenow-markdown-composer/
├── src/
│   ├── content/          # Content scripts
│   │   ├── index.ts                  # Entry point
│   │   ├── detector.ts               # ServiceNow page detection
│   │   ├── composer.ts               # Main composer orchestrator
│   │   ├── editor.ts                 # CodeMirror wrapper
│   │   ├── preview.ts                # Live preview with image resize UI
│   │   ├── toolbar.ts                # Formatting toolbar
│   │   ├── servicenow-context.ts     # Context & CSRF token detection
│   │   └── ...
│   ├── services/         # Business logic services
│   │   ├── image-upload-manager.ts   # Image upload orchestration
│   │   └── attachment-resolver.ts    # Attachment URL resolution
│   ├── background/       # Background service worker
│   │   └── service-worker.ts         # Message handling & API calls
│   ├── shared/           # Shared utilities
│   │   ├── config.ts                 # Configuration
│   │   ├── types.ts                  # TypeScript types
│   │   ├── markdown-converter.ts     # Markdown to HTML conversion
│   │   ├── state-manager.ts          # Storage & state management
│   │   └── ...
│   └── popup/            # Extension popup
├── dist/                 # Prebuilt extension (output of `npm run build`)
├── lib/                  # Vendored libraries (Showdown, Prism)
├── dictionaries/         # en_US spell-check dictionary
├── assets/               # Icons and images
├── generate-icons.js     # Icon generation script
├── manifest.json         # Extension manifest
├── webpack.config.js     # Webpack configuration
└── tsconfig.json         # TypeScript configuration
```

## Architecture

### Image Upload Flow

The extension uses a message-passing architecture to handle image uploads:

1. **Content Script** ([src/content/composer.ts](src/content/composer.ts))
   - User clicks image button in toolbar
   - Detects ServiceNow context (table name, record sys_id)
   - Detects CSRF token from `window.g_ck` or hidden inputs
   - Serializes file to ArrayBuffer for message passing

2. **Background Service Worker** ([src/background/service-worker.ts](src/background/service-worker.ts))
   - Receives upload request via `chrome.runtime.sendMessage`
   - Deserializes file from ArrayBuffer
   - Uploads to ServiceNow API with session cookies + CSRF token
   - Returns attachment metadata

3. **Preview & Storage**
   - Attachment metadata stored in Chrome local storage
   - Preview resolves `attachment:sys_id` URLs to full ServiceNow URLs
   - Final insertion converts custom syntax to standard markdown

This architecture works around Chrome's CORS restrictions while maintaining security.

### Image Resize Architecture

The Gmail-like image resize feature uses a callback-based architecture:

1. **Preview Component** ([src/content/preview.ts](src/content/preview.ts))
   - Wraps each `<img>` in a container with resize handles and toolbar
   - Handles drag events to resize proportionally (maintains aspect ratio)
   - Extracts `sys_id` from image URL after resize
   - Calls callback with `sys_id`, `alt`, and new `width`

2. **Editor Component** ([src/content/editor.ts](src/content/editor.ts))
   - Receives resize callback via Composer
   - Uses regex to find image tag by `sys_id`
   - Updates width attribute: `<img src="attachment:sys_id" alt="..." width="NEW_WIDTH">`
   - Changes sync in real-time during resize operations

3. **Markdown Converter** ([src/shared/markdown-converter.ts](src/shared/markdown-converter.ts))
   - Two Showdown extensions support both syntaxes:
     - HTML img tags: `<img src="attachment:id" width="300">` (preferred, for resize support)
     - Markdown syntax: `![alt](attachment:id)` (backward compatible)
   - Preserves width attributes during conversion
   - Resolves `attachment:sys_id` to full ServiceNow URLs

This architecture allows seamless visual resizing with automatic markdown updates.

## Development

### Available Scripts

- `npm run build` - Build for production
- `npm run dev` - Build in development mode with watch
- `npm run clean` - Remove dist folder
- `npm run pack` - Build and create extension.zip

### Key Configuration

The extension specifically targets the "Additional comments (CUSTOMER VISIBLE)" field using these selectors in [src/shared/config.ts](src/shared/config.ts):

```typescript
COMMENT_FIELDS: [
  '#activity-stream-comments-textarea',
  'textarea[data-stream-text-input="comments"]',
  'textarea[aria-label*="Additional comments" i]'
]
```

## Browser Compatibility

- Chrome (recommended)
- Edge (Chromium)
- Brave
- Other Chromium-based browsers

## Additional Features

### Find and Replace
- Press `Ctrl+F` or click the 🔍 Find button
- Opens CodeMirror's native find panel with:
  - Search with regex support
  - Replace and Replace All
  - Case-sensitive toggle
  - Match counter

### Clear Format
- Removes all markdown formatting while preserving plain text
- Useful for converting formatted content back to plain text
- Confirmation dialog prevents accidental data loss

### Draft Auto-Save
- Automatically saves your work every 5 seconds
- Drafts stored per ServiceNow field using Chrome local storage
- Prompts to restore draft when reopening composer
- Prevents data loss from browser crashes or accidental closures

### Smart Formatting Toggles
- Select bold text and press `Ctrl+B` to unbold
- Works with Italic, Underline, Highlight, and Code blocks
- Intelligently detects existing formatting and removes markers
- Preserves text content while toggling formatting on/off

## Known Issues

- Extension requires the page to be fully loaded before detecting comment fields
- Large content (>50KB) may cause performance issues
- Only works on `*.servicenow.com` and `*.service-now.com` domains

## Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

## License

MIT

## Acknowledgments

Built with assistance from Claude Sonnet 4.5
