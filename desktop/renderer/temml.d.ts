declare module "*/temml.mjs" {
	export interface Drawn {
		readonly type?: string;
		readonly text?: string;
		readonly attributes?: Readonly<Record<string, string | number | boolean>>;
		readonly classes?: readonly string[];
		readonly style?: Readonly<Record<string, string | number>>;
		readonly children?: readonly Drawn[];
	}

	export interface Settings {
		displayMode: boolean;
		throwOnError: boolean;
		trust: boolean;
		wrap: "none" | "tex" | "=";
		maxSize: [em: number, pt: number];
		maxExpand: number;
	}

	const temml: { __renderToMathMLTree: (tex: string, settings: Settings) => Drawn };
	export default temml;
}
