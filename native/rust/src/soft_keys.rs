use p256::ecdsa::signature::Signer;
use p256::ecdsa::{Signature, SigningKey};
use zeroize::Zeroizing;

use crate::{Error, Keys};

/// P-256 keys in software: what is kept is the key itself, held only in the item that keeps it.
/// Linux's keys, where the person said yes to a software key.
pub struct SoftwareKeys;

impl Keys for SoftwareKeys {
    fn hardware(&self) -> bool {
        false
    }

    fn make(&self) -> Result<Zeroizing<Vec<u8>>, Error> {
        let mut bytes = Zeroizing::new([0u8; 32]);
        loop {
            getrandom::fill(&mut bytes[..]).map_err(|_| Error::Failed)?;
            if let Ok(k) = SigningKey::from_slice(&bytes[..]) {
                return Ok(Zeroizing::new(k.to_bytes().to_vec()));
            }
        }
    }

    fn in_hardware(&self, _kept: &[u8]) -> bool {
        false
    }

    fn public_key(&self, kept: &[u8]) -> Result<Vec<u8>, Error> {
        let k = SigningKey::from_slice(kept).map_err(|_| Error::Failed)?;
        let point = k.verifying_key().to_sec1_bytes().to_vec();
        if point.len() == 65 { Ok(point) } else { Err(Error::Failed) }
    }

    fn sign(&self, kept: &[u8], message: &[u8]) -> Result<Vec<u8>, Error> {
        let k = SigningKey::from_slice(kept).map_err(|_| Error::Failed)?;
        let signature: Signature = k.sign(message);
        Ok(signature.to_bytes().to_vec())
    }

    fn forget(&self, _kept: &[u8]) {}
}
