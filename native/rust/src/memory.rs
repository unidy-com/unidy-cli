//! The ports in memory, for the tests.
use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;

use zeroize::Zeroizing;

use crate::{Clipboard, Error, Items};

#[derive(Clone, Default)]
pub struct MemoryItems(pub Rc<RefCell<HashMap<String, Vec<u8>>>>);

impl Items for MemoryItems {
    fn set(&self, name: &str, value: &[u8]) -> Result<(), Error> {
        self.0.borrow_mut().insert(name.to_owned(), value.to_vec());
        Ok(())
    }
    fn get(&self, name: &str) -> Result<Zeroizing<Vec<u8>>, Error> {
        self.0.borrow().get(name).cloned().map(Zeroizing::new).ok_or(Error::NotFound)
    }
    fn delete(&self, name: &str) -> Result<(), Error> {
        self.0.borrow_mut().remove(name).map(|_| ()).ok_or(Error::NotFound)
    }
}

#[derive(Clone, Default)]
pub struct MemoryClipboard(pub Rc<RefCell<Vec<(String, u32)>>>);

impl Clipboard for MemoryClipboard {
    fn copy_secret(&self, value: &str, seconds: u32) -> Result<(), Error> {
        self.0.borrow_mut().push((value.to_owned(), seconds));
        Ok(())
    }
}
