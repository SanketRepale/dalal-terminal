/* Start the view named in the address. */
VIEWS[location.pathname.replace(/^\/app\/|\/$/g, '')] ? open(location.pathname.replace(/^\/app\/|\/$/g, '')) : (location.href = '/app/orderblock');
ribbon();
