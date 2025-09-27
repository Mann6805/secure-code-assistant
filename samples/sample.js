// Sample JS file with insecure code

const SECRET = "mySuperSecretKey"; // hardcoded secret

function deleteUser(userId) {
    console.log("Deleting user: " + userId);
    // no auth check here
}

function transferFunds(from, to, amount) {
    console.log(`Transfer ${amount} from ${from} to ${to}`);
    // no auth check
}

// Normal function, safe
function sayHello(name) {
    console.log("Hello " + name);
}
