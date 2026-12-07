import path from 'node:path';

const PREFIX = '/content/images/';

/**
 * Posts reference body images as `/content/images/...`, but those files live in
 * the repo-root `content/images/` folder, which is not served from `public/`.
 * Rewrite such references to a path relative to the markdown file so Astro
 * treats them as local assets and runs them through its image pipeline
 * (the same files `heroImage` frontmatter already resolves through `image()`).
 */
export function remarkContentImages({ root = process.cwd() } = {}) {
	return (tree, file) => {
		const filePath = file.path ?? file.history?.[0];
		if (!filePath) return;
		const fromDir = path.dirname(filePath);

		const visit = (node) => {
			if (node.type === 'image' && typeof node.url === 'string' && node.url.startsWith(PREFIX)) {
				const target = path.join(root, decodeURI(node.url));
				let relative = path.relative(fromDir, target).split(path.sep).join('/');
				if (!relative.startsWith('.')) relative = `./${relative}`;
				node.url = relative;
			}
			if (Array.isArray(node.children)) node.children.forEach(visit);
		};
		visit(tree);
	};
}
