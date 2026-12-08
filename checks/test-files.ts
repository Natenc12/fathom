export function isTypeScriptTestFile(file: string): boolean {
	return /\.test\.[cm]?[jt]sx?$/.test(file);
}

export function isPythonTestFile(file: string): boolean {
	return /(^|\/)(test_[^/]*|[^/]*_test)\.py$/.test(file);
}
