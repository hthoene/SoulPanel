//! Where site and service are.

use std::fmt;
use std::io;
use std::net::{Ipv6Addr, TcpStream, ToSocketAddrs as _};
use std::time::Duration;

/// How long one address of the service has to take the connection.
const CONNECTING: Duration = Duration::from_secs(5);
/// So many addresses of a name are tried at most.
const MOST_TRIED: usize = 3;

/// The address of the site, such as `https://panel.example.org`. The service is behind the same one.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Address {
    pub(crate) is_secure: bool,
    /// As written: with the port if one was named, and an address of IPv6 in brackets.
    place: String,
    pub(crate) host: String,
    port: u16,
}

/// Why a text is no address of a site.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct BadAddress;

impl Address {
    /// Reads an address. Site and service are at its root, so nothing may stand behind the host.
    pub fn parse(text: &str) -> Result<Self, BadAddress> {
        let (is_secure, rest) = match text.split_once("://") {
            Some(("https", rest)) => (true, rest),
            Some(("http", rest)) => (false, rest),
            _ => return Err(BadAddress),
        };
        let place = rest.strip_suffix('/').unwrap_or(rest);
        let (host, port) = match place.rsplit_once(':') {
            Some((host, port)) if !port.contains(']') => {
                let is_number = port.bytes().all(|b| b.is_ascii_digit());
                let port = port.parse().ok().filter(|port| is_number && *port > 0);
                (host, port.ok_or(BadAddress)?)
            }
            _ => (place, if is_secure { 443 } else { 80 }),
        };
        let inner = host
            .strip_prefix('[')
            .and_then(|host| host.strip_suffix(']'));
        let is_letter = |b: u8| b.is_ascii_alphanumeric() || b"-.".contains(&b);
        let is_name = (1..=253).contains(&host.len()) && host.bytes().all(is_letter);
        let is_host = inner.map_or(is_name, |inner| inner.parse::<Ipv6Addr>().is_ok());
        if !is_host {
            return Err(BadAddress);
        }
        Ok(Self {
            is_secure,
            place: place.to_owned(),
            host: inner.unwrap_or(host).to_owned(),
            port,
        })
    }

    /// Where a browser goes: the page of this main version, with what a link says behind it.
    pub fn page(&self, version: u8, link: &dyn fmt::Display) -> String {
        format!("{self}/{version}/#{link}")
    }

    pub(crate) fn socket(&self) -> String {
        let word = if self.is_secure { "wss" } else { "ws" };
        format!("{word}://{}/ws", self.place)
    }

    pub(crate) fn connect(&self) -> io::Result<TcpStream> {
        let mut last = io::Error::new(io::ErrorKind::NotFound, "the name has no address");
        for address in (self.host.as_str(), self.port)
            .to_socket_addrs()?
            .take(MOST_TRIED)
        {
            match TcpStream::connect_timeout(&address, CONNECTING) {
                Ok(tcp) => return Ok(tcp),
                Err(error) => last = error,
            }
        }
        Err(last)
    }
}

impl fmt::Display for Address {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let word = if self.is_secure { "https" } else { "http" };
        write!(f, "{word}://{}", self.place)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_address_leads_to_the_page_and_to_the_service() {
        let address = Address::parse("https://panel.example.org/").unwrap();
        assert_eq!(
            address.page(1, &"1abc"),
            "https://panel.example.org/1/#1abc"
        );
        assert_eq!(address.socket(), "wss://panel.example.org/ws");
        assert_eq!((&*address.host, address.port), ("panel.example.org", 443));
        let own = Address::parse("http://[::1]:8080").unwrap();
        assert_eq!((&*own.host, own.port, own.is_secure), ("::1", 8080, false));
        assert_eq!(own.socket(), "ws://[::1]:8080/ws");
    }

    #[test]
    fn what_is_no_plain_address_of_a_site_is_refused() {
        for text in [
            "",
            "panel.example.org",
            "ftp://a",
            "https://",
            "https://a/b",
            "https://a?b",
            "https://a:0",
            "https://a:70000",
            "https://a:+1",
            "https://me@a",
            "https://a b",
            "https://[::1",
            "https://a#b",
        ] {
            assert_eq!(Address::parse(text), Err(BadAddress), "{text}");
        }
    }
}
