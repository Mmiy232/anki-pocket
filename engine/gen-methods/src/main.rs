// Emits the method-name map the Anki Pocket worker uses to turn the method names
// Anki's web pages POST (`/_anki/getDeckNames`) into rslib's (service, method) indices.
// License: GNU AGPL, version 3 or later.
//
// Usage: DESCRIPTORS_BIN=<anki_descriptors.bin> gen-methods <out.json>
//
// It uses anki_proto_gen::get_services over the same descriptor set rslib's build
// uses, so the indices are exactly the ones Backend::run_service_method dispatches
// on (the same ones Anki's generated Python interface uses). Names are camelCased
// like rslib/proto/typescript.rs does for ts/lib/generated/backend.ts.
//
// BackendAnkidroidService and BackendFrontendService are left out: the first is
// Android-only, the second is answered by the host application (Python in desktop
// Anki), not by rslib, as rslib/proto/python.rs also assumes.

use std::collections::BTreeMap;

use anki_proto_gen::descriptors_path;
use anki_proto_gen::get_services;
use anyhow::Context;
use anyhow::Result;
use inflections::Inflect;
use prost_reflect::DescriptorPool;

fn main() -> Result<()> {
    let out = std::env::args().nth(1).context("usage: gen-methods <out.json>")?;
    let bytes = std::fs::read(descriptors_path()).context("reading the descriptor set")?;
    let pool = DescriptorPool::decode(bytes.as_slice())?;
    let (_, services) = get_services(&pool);

    let mut map: BTreeMap<String, [usize; 2]> = BTreeMap::new();
    for service in &services {
        if ["BackendAnkidroidService", "BackendFrontendService"].contains(&service.name.as_str()) {
            continue;
        }
        for method in service.all_methods() {
            let name = method.name.to_camel_case();
            let previous = map.insert(name.clone(), [service.index, method.index]);
            anyhow::ensure!(previous.is_none(), "duplicate method name {name}");
        }
    }
    std::fs::write(&out, serde_json::to_string_pretty(&map)? + "\n")?;
    eprintln!("wrote {} methods to {out}", map.len());
    Ok(())
}
