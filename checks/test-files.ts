import path from "node:path";

export function isTypeScriptTestFile(file: string): boolean {
	return /\.test\.[cm]?[jt]sx?$/.test(file);
}

export function isTypeScriptSpecFile(file: string): boolean {
	return /\.spec\.[cm]?[jt]sx?$/.test(file);
}

export function isPythonTestFile(file: string): boolean {
	return /(^|\/)(test_[^/]*|[^/]*_test)\.py$/.test(file);
}

export function isAnyTestFile(file: string): boolean {
	return isTypeScriptTestFile(file) || isTypeScriptSpecFile(file) || isPythonTestFile(file);
}

export function isExampleDataForTests(file: string): boolean {
	return (
		path.posix.basename(file) === "conftest.py" ||
		/^stand[-_]?ins?\.[^/]+$/i.test(path.posix.basename(file)) ||
		/(^|\/)(fixtures|__fixtures__|__mocks__|testdata|test-data|test_data)\//.test(file)
	);
}

export function isTestOrExampleData(file: string): boolean {
	return isAnyTestFile(file) || isExampleDataForTests(file);
}
