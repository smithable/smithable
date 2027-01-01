/** The checked values of both, or an error for a name that is neither's or a value not of its kind. */
export function givenInput(sent, address, own) {
    const all = { ...address, ...own };
    for (const [name, value] of Object.entries(sent))
        if (value !== undefined &&
            value !== "" &&
            (!Object.hasOwn(all, name) || all[name] === undefined))
            throw new Error(`${name}: not what this page is asked, or not of its kind`);
    return all;
}
//# sourceMappingURL=given-input.js.map